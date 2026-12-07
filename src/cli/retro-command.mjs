// `ai1 retro [--since <hours>] [--sessions <n>] [--out <dir>]`: the material of a retro of ai1 itself on
// this machine. The `ai1 log --all` summary, and a digest of the sessions where ai1 got in the way most
// (Stop blocks, refusals, asks, gate bypasses): one compact text per session with the person's messages,
// ai1's hook messages and the agent's replies, so a reader (or a subagent) sees in minutes what the log
// cannot say - a block answered with "nothing to record", a guard worked round, a person who gave up.
// Digests hold conversation text: they stay in `--out` on this machine and never go into an issue.

import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { eventContentBlocks, isPersonPromptEvent } from '../core/transcript-scan.mjs';
import { formatAllReposSummary, listSessionTranscriptPaths, readAllDecisionLogs, readTranscriptEvents, summarizeAllRepos } from './log-command.mjs';

const DEFAULT_SINCE_HOURS = 168;
const DEFAULT_SESSION_COUNT = 10;
const FRICTION_DECISIONS = new Set(['block', 'deny', 'ask']);
const HOOK_MESSAGE = /(?:^|\n)ai1\/[a-z0-9-]+:/;
const STOP_FEEDBACK_PREFIX = 'Stop hook feedback';

function clipText(text, maxCharacters) {
  const flatText = String(text || '').replace(/\s+/g, ' ').trim();
  return flatText.length > maxCharacters ? `${flatText.slice(0, maxCharacters)}…` : flatText;
}

// One line per thing that matters in a transcript: `MM-DDTHH:MM KIND: text`. PERSON (what the person
// typed), HOOK (an ai1 message: a Stop block, or a refusal in a tool result), AGENT (its text), AGENT-TOOL
// (skills and ai1 commands it ran). Subagent events are left out.
export function digestTranscript(transcriptEvents) {
  const digestLines = [];
  for (const transcriptEvent of transcriptEvents) {
    if (transcriptEvent.isSidechain) continue;
    const timeText = String(transcriptEvent.timestamp || '').slice(5, 16);
    const messageContent = transcriptEvent.message?.content;
    if (transcriptEvent.type === 'user' && typeof messageContent === 'string' && messageContent.startsWith(STOP_FEEDBACK_PREFIX)) {
      digestLines.push(`${timeText} HOOK: ${clipText(messageContent.slice(STOP_FEEDBACK_PREFIX.length + 1), 400)}`);
    } else if (isPersonPromptEvent(transcriptEvent)) {
      const promptText = typeof messageContent === 'string' ? messageContent
        : messageContent.filter((contentBlock) => contentBlock.type === 'text').map((contentBlock) => contentBlock.text).join(' ');
      if (!promptText.trimStart().startsWith('<system-reminder>')) digestLines.push(`${timeText} PERSON: ${clipText(promptText, 700)}`);
    } else if (transcriptEvent.type === 'user') {
      for (const toolResult of eventContentBlocks(transcriptEvent, 'tool_result')) {
        const resultText = typeof toolResult.content === 'string' ? toolResult.content : JSON.stringify(toolResult.content || '');
        if (HOOK_MESSAGE.test(resultText)) digestLines.push(`${timeText} HOOK: ${clipText(resultText, 400)}`);
      }
    } else if (transcriptEvent.type === 'assistant') {
      for (const textBlock of eventContentBlocks(transcriptEvent, 'text')) {
        if (textBlock.text.trim()) digestLines.push(`${timeText} AGENT: ${clipText(textBlock.text, 350)}`);
      }
      for (const toolUse of eventContentBlocks(transcriptEvent, 'tool_use')) {
        const inputText = JSON.stringify(toolUse.input || {});
        if (toolUse.name === 'Skill' || /\bai1\b/.test(inputText.slice(0, 300))) digestLines.push(`${timeText} AGENT-TOOL ${toolUse.name}: ${clipText(inputText, 200)}`);
      }
    }
  }
  return digestLines.join('\n');
}

// Sessions ranked by friction: Stop blocks, refusals and asks, and gate bypasses named in `reason`.
export function rankSessionsByFriction(repoLogs, { sinceHours = DEFAULT_SINCE_HOURS, now = Date.now() } = {}) {
  const sinceMilliseconds = now - sinceHours * 3600 * 1000;
  const sessionFrictions = new Map();
  for (const repoLog of repoLogs) {
    for (const logEntry of repoLog.entries) {
      if (!logEntry.session || Date.parse(logEntry.at) < sinceMilliseconds) continue;
      const isFriction = FRICTION_DECISIONS.has(logEntry.decision) || String(logEntry.reason || '').startsWith('bypass-');
      if (!isFriction) continue;
      const sessionFriction = sessionFrictions.get(logEntry.session) || { session: logEntry.session, repo: repoLog.name, friction: 0, modules: {} };
      sessionFriction.friction += 1;
      const countedName = logEntry.reason ? `${logEntry.module}:${logEntry.reason}` : `${logEntry.module}:${logEntry.decision}`;
      sessionFriction.modules[countedName] = (sessionFriction.modules[countedName] || 0) + 1;
      sessionFrictions.set(logEntry.session, sessionFriction);
    }
  }
  return [...sessionFrictions.values()].sort((firstSession, secondSession) => secondSession.friction - firstSession.friction);
}

export function runRetroCommand({ sinceHours = DEFAULT_SINCE_HOURS, sessionCount = DEFAULT_SESSION_COUNT, outputDirectory, environment = process.env, homeDirectory = homedir(), now = Date.now() } = {}) {
  const digestDirectory = outputDirectory || join(tmpdir(), `ai1-retro-${new Date(now).toISOString().slice(0, 10)}`);
  mkdirSync(digestDirectory, { recursive: true });
  const summaryText = formatAllReposSummary(summarizeAllRepos({ sinceHours, environment, homeDirectory, now }));
  writeFileSync(join(digestDirectory, 'summary.txt'), `${summaryText}\n`);
  const digestedSessions = [];
  for (const rankedSession of rankSessionsByFriction(readAllDecisionLogs(environment, homeDirectory), { sinceHours, now }).slice(0, sessionCount)) {
    const [transcriptPath] = listSessionTranscriptPaths(rankedSession.session, homeDirectory);
    if (!transcriptPath) continue;
    const digestPath = join(digestDirectory, `${rankedSession.repo}__${rankedSession.session}.txt`);
    writeFileSync(digestPath, `${digestTranscript(readTranscriptEvents(transcriptPath, (transcriptLine) => transcriptLine.includes('"type":"user"') || transcriptLine.includes('"type":"assistant"')))}\n`);
    digestedSessions.push({ ...rankedSession, digestPath });
  }
  return [
    `ai1 retro: the last ${sinceHours} hours on this machine, in ${digestDirectory} (local only: digests hold conversation text).`,
    `summary: ${join(digestDirectory, 'summary.txt')} (ai1 log --all)`,
    digestedSessions.length ? `the ${digestedSessions.length} sessions where ai1 got in the way most:` : 'no session with blocks, refusals, asks or bypasses has a transcript here.',
    ...digestedSessions.map((digestedSession) => `  ${digestedSession.repo} ${digestedSession.session}: ${digestedSession.friction} (${Object.entries(digestedSession.modules).map(([countedName, countValue]) => `${countedName} ${countValue}`).join(', ')})\n    ${digestedSession.digestPath}`),
  ].join('\n');
}
