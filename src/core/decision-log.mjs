// Local log of what every module decided, for `ai1 log` and issue reports: one JSON line per module
// run, metadata only (no command, path or text, so nothing private), in the state directory, one file
// per repo shared by its worktrees, rotated at 2 MB (one old file kept). Off with AI1_DECISION_LOG=0.
// Writing never fails the hook.

import { appendFileSync, existsSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveStateDirectory, shortHash } from './session-state.mjs';

const MAX_LOG_BYTES = 2 * 1024 * 1024;
const PLUGIN_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STACK_FRAME_LOCATION = /\(?((?:file:\/\/)?[^()\s]+?):(\d+):\d+\)?$/;

// What failed, without anything private: the error class and the first stack frame inside the plugin,
// as a plugin-relative `file:line` ("TypeError at src/verify/test-guard.mjs:57"). Messages and frames
// outside the plugin can hold paths or content, so they are left out.
export function errorSignature(thrownValue, pluginRoot = PLUGIN_ROOT) {
  const errorName = thrownValue?.name || 'Error';
  for (const stackLine of String(thrownValue?.stack || '').split('\n').slice(1)) {
    const frameMatch = stackLine.trim().match(STACK_FRAME_LOCATION);
    if (!frameMatch) continue;
    const framePath = frameMatch[1].startsWith('file://') ? fileURLToPath(frameMatch[1]) : frameMatch[1];
    const pluginRelativePath = relative(pluginRoot, framePath);
    if (!pluginRelativePath.startsWith('..') && !pluginRelativePath.startsWith(sep) && pluginRelativePath !== framePath) {
      return `${errorName} at ${pluginRelativePath.split(sep).join('/')}:${frameMatch[2]}`;
    }
  }
  return errorName;
}

export function isDecisionLogEnabled(environment = process.env) {
  return environment.AI1_DECISION_LOG !== '0';
}

export function decisionLogPath(sharedRoot, environment = process.env) {
  return join(resolveStateDirectory(environment), `decisions-${shortHash(sharedRoot)}.jsonl`);
}

// What a module's decision added: the length of its context text or its reason.
export function decisionCharacters(moduleDecision) {
  return String(moduleDecision?.text || moduleDecision?.reason || '').length;
}

export function readPluginVersion() {
  return JSON.parse(readFileSync(new URL('../../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version;
}

// Every line says which ai1 version decided it, so a retro can tell a fixed problem from a live one.
export function appendDecisionLog(logEntries, sharedRoot, environment = process.env) {
  if (!logEntries.length || !isDecisionLogEnabled(environment)) return;
  try {
    const logPath = decisionLogPath(sharedRoot, environment);
    if (existsSync(logPath) && statSync(logPath).size > MAX_LOG_BYTES) {
      // The old `.1` is about to be overwritten: its days stay in the history first.
      if (existsSync(`${logPath}.1`)) appendDailyHistory(readLogLines(`${logPath}.1`), historyPath(sharedRoot, environment));
      renameSync(logPath, `${logPath}.1`);
    }
    const pluginVersion = readPluginVersion();
    appendFileSync(logPath, logEntries.map((logEntry) => JSON.stringify({ ...logEntry, version: pluginVersion })).join('\n') + '\n');
    // Which repo the hashed file belongs to, for `ai1 log --all` on this machine only: never in an issue.
    const repoSidecarPath = logPath.replace(/\.jsonl$/, '.repo');
    if (!existsSync(repoSidecarPath)) writeFileSync(repoSidecarPath, JSON.stringify({ name: basename(sharedRoot), path: sharedRoot }));
  } catch {
    // A log that cannot be written is only a missing measurement.
  }
}

// Where hooks may have written: hooks get CLAUDE_PLUGIN_DATA, a shell does not, so the CLI reads every
// candidate - that variable's state dir when set, else each ai1 plugin data dir (`ai1-ai1` installed,
// `ai1-inline` from --plugin-dir) and the fallback cache. Existing folders only; nothing is created.
export function listStateDirectoriesToRead(environment = process.env, homeDirectory = homedir()) {
  if (environment.CLAUDE_PLUGIN_DATA) return [join(environment.CLAUDE_PLUGIN_DATA, 'state')].filter((stateDirectory) => existsSync(stateDirectory));
  const pluginDataDirectory = join(homeDirectory, '.claude', 'plugins', 'data');
  const pluginStateDirectories = existsSync(pluginDataDirectory)
    ? readdirSync(pluginDataDirectory).filter((dataFolderName) => dataFolderName.startsWith('ai1-')).map((dataFolderName) => join(pluginDataDirectory, dataFolderName, 'state'))
    : [];
  const fallbackDirectory = join(environment.XDG_CACHE_HOME || join(homeDirectory, '.cache'), 'ai1');
  return [...pluginStateDirectories, fallbackDirectory].filter((stateDirectory) => existsSync(stateDirectory));
}

const DECISION_LOG_FILE = /^decisions-([0-9a-f]+)\.jsonl$/;

// Every repo with a decision log on this machine: [{ hash, name, path }], named by the log's `.repo`
// sidecar (path null when it has none or it is broken).
export function listLoggedRepositories(environment = process.env, homeDirectory = homedir()) {
  const loggedRepositories = new Map();
  for (const stateDirectory of listStateDirectoriesToRead(environment, homeDirectory)) {
    for (const stateFileName of readdirSync(stateDirectory)) {
      const logHash = stateFileName.match(DECISION_LOG_FILE)?.[1];
      if (!logHash) continue;
      const loggedRepository = loggedRepositories.get(logHash) || { hash: logHash, name: logHash, path: null };
      const sidecarPath = join(stateDirectory, `decisions-${logHash}.repo`);
      try {
        if (existsSync(sidecarPath)) Object.assign(loggedRepository, JSON.parse(readFileSync(sidecarPath, 'utf8')));
      } catch {
        // A broken sidecar only loses the name.
      }
      loggedRepositories.set(logHash, loggedRepository);
    }
  }
  return [...loggedRepositories.values()];
}

function readLogLines(logPath) {
  return [`${logPath}.1`, logPath].filter((candidatePath) => existsSync(candidatePath)).flatMap((candidatePath) => readFileSync(candidatePath, 'utf8').split('\n'))
    .flatMap((logLine) => {
      try {
        return logLine ? [JSON.parse(logLine)] : [];
      } catch {
        return [];
      }
    });
}

// Daily history: what rotation would lose, folded into one row per day and module, event, decision,
// reason, version and delegated, with runs, ms and characters (`history-<hash>.jsonl`, kept 90 days).
const HISTORY_DAYS = 90;
const DAILY_ROW_KEYS = ['day', 'module', 'event', 'decision', 'reason', 'version', 'delegated'];

export function historyPath(sharedRoot, environment = process.env) {
  return join(resolveStateDirectory(environment), `history-${shortHash(sharedRoot)}.jsonl`);
}

export function foldIntoDailyRows(logEntries) {
  const dailyRows = new Map();
  for (const logEntry of logEntries) {
    const rowKeyValues = { ...logEntry, day: String(logEntry.at || '').slice(0, 10) };
    const rowKey = JSON.stringify(DAILY_ROW_KEYS.map((keyName) => rowKeyValues[keyName] ?? null));
    const dailyRow = dailyRows.get(rowKey) || Object.fromEntries([...DAILY_ROW_KEYS.filter((keyName) => rowKeyValues[keyName] != null)
      .map((keyName) => [keyName, rowKeyValues[keyName]]), ['runs', 0], ['ms', 0], ['chars', 0]]);
    dailyRow.runs += 1;
    dailyRow.ms = Math.round((dailyRow.ms + (logEntry.ms || 0)) * 100) / 100;
    dailyRow.chars += logEntry.chars || 0;
    dailyRows.set(rowKey, dailyRow);
  }
  return [...dailyRows.values()];
}

export function appendDailyHistory(logEntries, historyFilePath, nowMilliseconds = Date.now()) {
  const oldestDay = new Date(nowMilliseconds - HISTORY_DAYS * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const keptRows = readLogLines(historyFilePath).filter((dailyRow) => dailyRow.day >= oldestDay);
  const newRows = foldIntoDailyRows(logEntries).filter((dailyRow) => dailyRow.day >= oldestDay);
  writeFileSync(historyFilePath, [...keptRows, ...newRows].map((dailyRow) => JSON.stringify(dailyRow)).join('\n') + '\n');
}

// This repo's daily history rows from every state dir.
export function readDecisionHistory(sharedRoot, environment = process.env, homeDirectory = homedir()) {
  const historyFileName = `history-${shortHash(sharedRoot)}.jsonl`;
  return listStateDirectoriesToRead(environment, homeDirectory).flatMap((stateDirectory) => {
    const historyFilePath = join(stateDirectory, historyFileName);
    return existsSync(historyFilePath) ? readLogLines(historyFilePath) : [];
  });
}

// Every entry of this repo from every state dir, oldest first; broken lines are skipped.
export function readDecisionLog(sharedRoot, environment = process.env, homeDirectory = homedir()) {
  const logFileName = `decisions-${shortHash(sharedRoot)}.jsonl`;
  return listStateDirectoriesToRead(environment, homeDirectory)
    .flatMap((stateDirectory) => readLogLines(join(stateDirectory, logFileName)))
    .sort((firstEntry, secondEntry) => String(firstEntry.at).localeCompare(String(secondEntry.at)));
}
