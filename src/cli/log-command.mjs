// `ai1 log [--session <id>] [--since <hours>] [--json]`: what ai1's modules decided in this repo, from
// the local decision log (core/decision-log) - per module: runs, decisions, time and characters added
// to the agent's context, errors by signature, rules behind its asks; then the latest asks, refusals,
// blocks and errors.
// `ai1 log --all`: the same for every repo on this machine (named by the logs' `.repo` sidecars), with
// what the person answered to each ask, read from the session transcripts: the retro of the ai1 repo.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { foldIntoDailyRows, listLoggedRepositories, readDecisionHistory, readDecisionLog } from '../core/decision-log.mjs';
import { eventContentBlocks, isPersonPromptEvent } from '../core/transcript-scan.mjs';
import { toolUseMayWriteFiles } from '../core/session-writes.mjs';

const NOTEWORTHY_DECISIONS = new Set(['ask', 'deny', 'block', 'error']);
const RECENT_ENTRY_COUNT = 10;
// How Claude Code records a permission the person refused (tool_result with is_error).
const REFUSAL_TEXT = /doesn't want to proceed with this tool use|tool use was rejected/;

function countInto(counts, countedKey) {
  counts[countedKey] = (counts[countedKey] || 0) + 1;
}

// `askOutcomes`: Map of tool_use_id -> 'approved' | 'refused', from findAskOutcomes.
// `blockOutcomes`: Map of Stop block entry -> what the forced turn did, from findStopBlockOutcomes.
export function summarizeDecisionLog(logEntries, { sessionId, sinceHours, now = Date.now(), askOutcomes, blockOutcomes } = {}) {
  const sinceMilliseconds = Number.isFinite(sinceHours) ? now - sinceHours * 3600 * 1000 : -Infinity;
  const selectedEntries = logEntries.filter((logEntry) => (!sessionId || logEntry.session === sessionId) && Date.parse(logEntry.at) >= sinceMilliseconds);
  const moduleSummaries = new Map();
  for (const logEntry of selectedEntries) {
    const moduleSummary = moduleSummaries.get(logEntry.module) || { module: logEntry.module, runs: 0, decisions: {}, totalMs: 0, maxMs: 0, chars: 0 };
    // A `trimmed` entry is not a run: its module's text was cut to fit the hook limit (core/hook-dispatch).
    if (logEntry.decision === 'trimmed') {
      moduleSummary.trims = (moduleSummary.trims || 0) + 1;
      moduleSummary.trimmedChars = (moduleSummary.trimmedChars || 0) + (logEntry.removed || 0);
      moduleSummaries.set(logEntry.module, moduleSummary);
      continue;
    }
    moduleSummary.runs += 1;
    moduleSummary.decisions[logEntry.decision] = (moduleSummary.decisions[logEntry.decision] || 0) + 1;
    moduleSummary.totalMs += logEntry.ms || 0;
    moduleSummary.maxMs = Math.max(moduleSummary.maxMs, logEntry.ms || 0);
    moduleSummary.chars += logEntry.chars || 0;
    if (logEntry.error) countInto(moduleSummary.errors ||= {}, logEntry.error);
    for (const ruleId of logEntry.rules || []) countInto(moduleSummary.rules ||= {}, ruleId);
    if (askOutcomes && logEntry.decision === 'ask') countInto(moduleSummary.asks ||= {}, askOutcomes.get(logEntry.toolUse) || 'unknown');
    if (logEntry.reason) countInto(moduleSummary.reasons ||= {}, logEntry.reason);
    if (blockOutcomes && logEntry.event === 'Stop' && logEntry.decision === 'block') countInto(moduleSummary.afterBlocks ||= {}, blockOutcomes.get(logEntry) || 'unknown');
    if (logEntry.delegated) moduleSummary.delegatedRuns = (moduleSummary.delegatedRuns || 0) + 1;
    moduleSummaries.set(logEntry.module, moduleSummary);
  }
  const versions = {};
  for (const logEntry of selectedEntries) countInto(versions, logEntry.version || 'unknown');
  const roundMilliseconds = (milliseconds) => Math.round(milliseconds * 100) / 100;
  return {
    entries: selectedEntries.length,
    sessions: new Set(selectedEntries.map((logEntry) => logEntry.session)).size,
    versions,
    modules: [...moduleSummaries.values()]
      .map((moduleSummary) => ({ ...moduleSummary, totalMs: roundMilliseconds(moduleSummary.totalMs), avgMs: roundMilliseconds(moduleSummary.totalMs / (moduleSummary.runs || 1)) }))
      .sort((firstSummary, secondSummary) => secondSummary.totalMs - firstSummary.totalMs),
    recent: selectedEntries.filter((logEntry) => NOTEWORTHY_DECISIONS.has(logEntry.decision)).slice(-RECENT_ENTRY_COUNT),
  };
}

export function formatDecisionSummary(decisionSummary) {
  if (decisionSummary.entries === 0) return 'ai1 log: no decisions recorded for this selection (the log is off with AI1_DECISION_LOG=0).';
  const listCounts = (counts) => Object.entries(counts).map(([countedKey, countValue]) => `${countedKey} ${countValue}`).join(', ');
  const outputLines = [`${decisionSummary.entries} module runs in ${decisionSummary.sessions} session(s)`
    + (decisionSummary.versions ? ` (ai1 versions: ${listCounts(decisionSummary.versions)})` : '') + ', slowest first:'];
  for (const moduleSummary of decisionSummary.modules) {
    const decisionCounts = Object.entries(moduleSummary.decisions).map(([decisionKind, decisionCount]) => `${decisionKind} ${decisionCount}`).join(', ');
    outputLines.push(`  ${moduleSummary.module}: ${moduleSummary.runs} runs (${decisionCounts}); ${moduleSummary.totalMs} ms total, ${moduleSummary.avgMs} avg, ${moduleSummary.maxMs} max; ${moduleSummary.chars} chars added`
      + (moduleSummary.trims ? `; cut to fit the hook limit ${moduleSummary.trims} time(s), ${moduleSummary.trimmedChars} chars left out` : '')
      + (moduleSummary.asks ? `; asks answered: ${listCounts(moduleSummary.asks)}` : '')
      + (moduleSummary.rules ? `; rules: ${listCounts(moduleSummary.rules)}` : '')
      + (moduleSummary.reasons ? `; reasons: ${listCounts(moduleSummary.reasons)}` : '')
      + (moduleSummary.afterBlocks ? `; the agent after its blocks: ${listCounts(moduleSummary.afterBlocks)}` : '')
      + (moduleSummary.delegatedRuns ? `; ${moduleSummary.delegatedRuns} runs in delegated sessions` : '')
      + (moduleSummary.errors ? `; errors: ${listCounts(moduleSummary.errors)}` : ''));
  }
  if (decisionSummary.recent.length) {
    outputLines.push('latest asks, refusals, blocks and errors:');
    for (const logEntry of decisionSummary.recent) outputLines.push(`  ${logEntry.at} ${logEntry.event}${logEntry.tool ? `/${logEntry.tool}` : ''} ${logEntry.module}: ${logEntry.decision}`);
  }
  return outputLines.join('\n');
}

// `ai1 log --by-version`: per ai1 version, per module, runs and the decisions and reasons that were not a
// plain allow, from the live log and the daily history (up to 90 days). Lines older than the version
// field count as `unknown`.
export function summarizeByVersion(logEntries, historyRows = []) {
  const versionSummaries = new Map();
  for (const dailyRow of [...foldIntoDailyRows(logEntries.filter((logEntry) => logEntry.decision !== 'trimmed')), ...historyRows.filter((dailyRow) => dailyRow.decision !== 'trimmed')]) {
    const versionName = dailyRow.version || 'unknown';
    const versionSummary = versionSummaries.get(versionName) || { version: versionName, firstDay: dailyRow.day, lastDay: dailyRow.day, runs: 0, modules: {} };
    versionSummary.firstDay = dailyRow.day < versionSummary.firstDay ? dailyRow.day : versionSummary.firstDay;
    versionSummary.lastDay = dailyRow.day > versionSummary.lastDay ? dailyRow.day : versionSummary.lastDay;
    versionSummary.runs += dailyRow.runs;
    const moduleSummary = versionSummary.modules[dailyRow.module] ||= { runs: 0, decisions: {}, reasons: {} };
    moduleSummary.runs += dailyRow.runs;
    if (dailyRow.decision !== 'allow') moduleSummary.decisions[dailyRow.decision] = (moduleSummary.decisions[dailyRow.decision] || 0) + dailyRow.runs;
    if (dailyRow.reason) moduleSummary.reasons[dailyRow.reason] = (moduleSummary.reasons[dailyRow.reason] || 0) + dailyRow.runs;
    versionSummaries.set(versionName, versionSummary);
  }
  const versionOrder = (versionName) => (versionName === 'unknown' ? [-1] : versionName.split('.').map(Number));
  return [...versionSummaries.values()].sort((firstSummary, secondSummary) => {
    const [firstParts, secondParts] = [versionOrder(firstSummary.version), versionOrder(secondSummary.version)];
    for (let partIndex = 0; partIndex < Math.max(firstParts.length, secondParts.length); partIndex += 1) {
      if ((firstParts[partIndex] ?? 0) !== (secondParts[partIndex] ?? 0)) return (secondParts[partIndex] ?? 0) - (firstParts[partIndex] ?? 0);
    }
    return 0;
  });
}

export function formatByVersion(versionSummaries) {
  if (!versionSummaries.length) return 'ai1 log --by-version: no decisions recorded.';
  const listCounts = (counts) => Object.entries(counts).map(([countedKey, countValue]) => `${countedKey} ${countValue}`).join(', ');
  return versionSummaries.map((versionSummary) => [
    `== ai1 ${versionSummary.version} (${versionSummary.firstDay} to ${versionSummary.lastDay}, ${versionSummary.runs} runs)`,
    ...Object.entries(versionSummary.modules)
      .filter(([, moduleSummary]) => Object.keys(moduleSummary.decisions).length || Object.keys(moduleSummary.reasons).length)
      .map(([moduleName, moduleSummary]) => `  ${moduleName}: ${moduleSummary.runs} runs; ${listCounts(moduleSummary.decisions) || 'all allow'}`
        + (Object.keys(moduleSummary.reasons).length ? `; reasons: ${listCounts(moduleSummary.reasons)}` : '')),
  ].join('\n')).join('\n\n');
}

// Every repo's log in every state dir: [{ hash, name, path, entries }], named by its `.repo` sidecar.
export function readAllDecisionLogs(environment = process.env, homeDirectory = homedir()) {
  return listLoggedRepositories(environment, homeDirectory)
    .map((repoLog) => ({ ...repoLog, entries: repoLog.path ? readDecisionLog(repoLog.path, environment, homeDirectory) : [] }))
    .filter((repoLog) => repoLog.entries.length);
}

// The transcript files of a session on this machine: `~/.claude/projects/*/<session>.jsonl`, plus its
// subagents' when `withSubagents`.
export function listSessionTranscriptPaths(sessionId, homeDirectory, { withSubagents = false } = {}) {
  const projectsDirectory = join(homeDirectory, '.claude', 'projects');
  if (!existsSync(projectsDirectory)) return [];
  return readdirSync(projectsDirectory).flatMap((projectFolderName) => {
    const projectFolder = join(projectsDirectory, projectFolderName);
    const subagentsFolder = join(projectFolder, sessionId, 'subagents');
    return [join(projectFolder, `${sessionId}.jsonl`),
      ...(withSubagents && existsSync(subagentsFolder) ? readdirSync(subagentsFolder).filter((fileName) => fileName.endsWith('.jsonl')).map((fileName) => join(subagentsFolder, fileName)) : [])];
  }).filter((candidatePath) => existsSync(candidatePath));
}

export function readTranscriptEvents(transcriptPath, lineFilter) {
  return readFileSync(transcriptPath, 'utf8').split('\n').flatMap((transcriptLine) => {
    if (!lineFilter(transcriptLine)) return [];
    try {
      return [JSON.parse(transcriptLine)];
    } catch {
      return [];
    }
  });
}

function groupBySession(logEntries, isWanted) {
  const entriesBySession = new Map();
  for (const logEntry of logEntries) {
    if (!logEntry.session || !isWanted(logEntry)) continue;
    if (!entriesBySession.has(logEntry.session)) entriesBySession.set(logEntry.session, []);
    entriesBySession.get(logEntry.session).push(logEntry);
  }
  return entriesBySession;
}

// What the person answered to each ask: the tool_result of that tool call in the session transcript
// (and its subagents'), refused when Claude Code says so, approved when the tool ran (even if it then
// failed). Calls with no transcript stay unknown.
export function findAskOutcomes(logEntries, homeDirectory = homedir()) {
  const askOutcomes = new Map();
  for (const [sessionId, askEntries] of groupBySession(logEntries, (logEntry) => logEntry.decision === 'ask' && logEntry.toolUse)) {
    const toolUseIds = new Set(askEntries.map((askEntry) => askEntry.toolUse));
    for (const transcriptPath of listSessionTranscriptPaths(sessionId, homeDirectory, { withSubagents: true })) {
      for (const transcriptEvent of readTranscriptEvents(transcriptPath, (transcriptLine) => transcriptLine.includes('"tool_result"'))) {
        for (const contentBlock of eventContentBlocks(transcriptEvent, 'tool_result')) {
          if (!toolUseIds.has(contentBlock.tool_use_id)) continue;
          const resultText = typeof contentBlock.content === 'string' ? contentBlock.content : JSON.stringify(contentBlock.content || '');
          askOutcomes.set(contentBlock.tool_use_id, contentBlock.is_error && REFUSAL_TEXT.test(resultText) ? 'refused' : 'approved');
        }
      }
    }
  }
  return askOutcomes;
}

const STOP_FEEDBACK_PREFIX = 'Stop hook feedback';
const BLOCKING_MODULE = /(?:^|\n)ai1\/([a-z0-9-]+):/g;
const OUTCOME_RANK = ['nothing', 'read', 'command', 'file', 'bundle'];
const FILE_EDITING_TOOL_NAMES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
// How close (ms) a block in the transcript must follow its log line to be the same block.
const BLOCK_MATCH_MILLISECONDS = 60_000;

// The strongest thing one tool call did: wrote the knowledge bundle, another file, ran a command that
// may write, or only read.
export function classifyToolUse(toolUse) {
  const isBundlePath = (text) => /(?:^|[\s'"/])\.ai1\/okf\//.test(String(text || ''));
  if (FILE_EDITING_TOOL_NAMES.has(toolUse.name)) return isBundlePath(toolUse.input?.file_path ?? toolUse.input?.notebook_path) ? 'bundle' : 'file';
  if (!toolUseMayWriteFiles(toolUse)) return 'read';
  return toolUse.name === 'Bash' && isBundlePath(toolUse.input?.command) ? 'bundle' : 'command';
}

// The turns ai1's Stop blocks forced, from a transcript: [{ atMilliseconds, modules, outcome }]. A
// forced turn runs from the block to the next block or the next prompt of the person; its outcome is
// the strongest of its tool calls (`nothing` when the agent only wrote text). Modules blocking together
// share one turn, so they share its outcome.
export function readForcedTurns(transcriptEvents) {
  const forcedTurns = [];
  let currentTurn = null;
  for (const transcriptEvent of transcriptEvents) {
    const messageContent = transcriptEvent.message?.content;
    if (transcriptEvent.type === 'user' && typeof messageContent === 'string' && messageContent.startsWith(STOP_FEEDBACK_PREFIX)) {
      const blockingModules = [...messageContent.matchAll(BLOCKING_MODULE)].map((moduleMatch) => moduleMatch[1]);
      currentTurn = blockingModules.length ? { atMilliseconds: Date.parse(transcriptEvent.timestamp), modules: blockingModules, outcome: 'nothing' } : null;
      if (currentTurn) forcedTurns.push(currentTurn);
      continue;
    }
    if (isPersonPromptEvent(transcriptEvent)) {
      currentTurn = null;
      continue;
    }
    if (!currentTurn || transcriptEvent.type !== 'assistant') continue;
    for (const toolUse of eventContentBlocks(transcriptEvent, 'tool_use')) {
      const toolOutcome = classifyToolUse(toolUse);
      if (OUTCOME_RANK.indexOf(toolOutcome) > OUTCOME_RANK.indexOf(currentTurn.outcome)) currentTurn.outcome = toolOutcome;
    }
  }
  return forcedTurns;
}

// What the agent did in the turn each Stop block forced: Map of log entry -> outcome. Blocks with no
// transcript, or none near the log line, are left out (unknown).
export function findStopBlockOutcomes(logEntries, homeDirectory = homedir()) {
  const blockOutcomes = new Map();
  const isStopBlock = (logEntry) => logEntry.event === 'Stop' && logEntry.decision === 'block';
  for (const [sessionId, blockEntries] of groupBySession(logEntries, isStopBlock)) {
    const forcedTurns = listSessionTranscriptPaths(sessionId, homeDirectory).flatMap((transcriptPath) => readForcedTurns(readTranscriptEvents(transcriptPath,
      (transcriptLine) => transcriptLine.includes('"type":"user"') || transcriptLine.includes('"type":"assistant"'))));
    for (const blockEntry of blockEntries) {
      const blockMilliseconds = Date.parse(blockEntry.at);
      const forcedTurn = forcedTurns.find((candidateTurn) => candidateTurn.modules.includes(blockEntry.module)
        && candidateTurn.atMilliseconds >= blockMilliseconds && candidateTurn.atMilliseconds - blockMilliseconds <= BLOCK_MATCH_MILLISECONDS);
      if (forcedTurn) blockOutcomes.set(blockEntry, forcedTurn.outcome);
    }
  }
  return blockOutcomes;
}

// Asks and Stop blocks answered from the transcripts, only for the entries the selection keeps (reading
// transcripts is the slow part).
function readOutcomes(logEntries, { sessionId, sinceHours, now = Date.now(), homeDirectory = homedir() }) {
  const sinceMilliseconds = Number.isFinite(sinceHours) ? now - sinceHours * 3600 * 1000 : -Infinity;
  const selectedEntries = logEntries.filter((logEntry) => (!sessionId || logEntry.session === sessionId) && Date.parse(logEntry.at) >= sinceMilliseconds);
  return { askOutcomes: findAskOutcomes(selectedEntries, homeDirectory), blockOutcomes: findStopBlockOutcomes(selectedEntries, homeDirectory) };
}

export function summarizeAllRepos({ sinceHours, environment = process.env, homeDirectory = homedir(), now = Date.now() } = {}) {
  return readAllDecisionLogs(environment, homeDirectory).map((repoLog) => ({
    repo: repoLog.name,
    path: repoLog.path,
    ...summarizeDecisionLog(repoLog.entries, { sinceHours, now, ...readOutcomes(repoLog.entries, { sinceHours, now, homeDirectory }) }),
  })).filter((repoSummary) => repoSummary.entries > 0);
}

export function formatAllReposSummary(repoSummaries) {
  if (!repoSummaries.length) return 'ai1 log --all: no decisions recorded on this machine for this selection.';
  return repoSummaries.map((repoSummary) => `== ${repoSummary.repo} (${repoSummary.path || 'unknown path'})\n${formatDecisionSummary(repoSummary)}`).join('\n\n');
}

export function runLogCommand(sharedRoot, { sessionId, sinceHours, wantsJson, allRepos = false, byVersion = false, environment = process.env, homeDirectory } = {}) {
  if (byVersion) {
    const repoPaths = allRepos ? listLoggedRepositories(environment, homeDirectory).map((repoLog) => repoLog.path).filter(Boolean) : [sharedRoot];
    const versionSummaries = summarizeByVersion(
      repoPaths.flatMap((repoPath) => readDecisionLog(repoPath, environment, homeDirectory)),
      repoPaths.flatMap((repoPath) => readDecisionHistory(repoPath, environment, homeDirectory)),
    );
    return wantsJson ? JSON.stringify(versionSummaries, null, 2) : formatByVersion(versionSummaries);
  }
  if (allRepos) {
    const repoSummaries = summarizeAllRepos({ sinceHours, environment, homeDirectory });
    return wantsJson ? JSON.stringify(repoSummaries, null, 2) : formatAllReposSummary(repoSummaries);
  }
  const logEntries = readDecisionLog(sharedRoot, environment, homeDirectory);
  const decisionSummary = summarizeDecisionLog(logEntries, { sessionId, sinceHours, ...readOutcomes(logEntries, { sessionId, sinceHours, homeDirectory }) });
  return wantsJson ? JSON.stringify(decisionSummary, null, 2) : formatDecisionSummary(decisionSummary);
}
