#!/usr/bin/env node
// Measures whether a plugin skill gets loaded on the phrases that should load it and stays out on the
// ones that should not, for step 6 of the ai1-skill-design project skill. Each phrase runs in a fresh
// `claude -p` session on an empty scratch folder, with the plugin from --plugin-dir; the run stops at
// the first Skill call, at the end of the turn, after a few other tool calls or on timeout.
//   node .claude/skills/ai1-skill-design/trigger-check.mjs <skill-folder> <phrases-file> [--plugin-dir <path>] [--runs <n>]
// Phrases file: one phrase per line, `+ ` should load the skill, `- ` should not; other lines ignored.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const MAX_OTHER_TOOL_CALLS = 6;
const RUN_TIMEOUT_MILLISECONDS = 180_000;

function readOption(optionName, defaultValue) {
  const optionIndex = process.argv.indexOf(optionName);
  return optionIndex > 0 ? process.argv[optionIndex + 1] : defaultValue;
}

function readPhrases(phrasesFilePath) {
  return readFileSync(phrasesFilePath, 'utf8').split(/\r?\n/)
    .map((phraseLine) => phraseLine.match(/^([+-])\s+(.+)$/))
    .filter(Boolean)
    .map(([, expectationMark, phraseText]) => ({ phraseText: phraseText.trim(), shouldLoad: expectationMark === '+' }));
}

// The skills the agent called before doing other work, read from the stream-json events.
function runPhrase(phraseText, pluginDirectory) {
  const scratchDirectory = mkdtempSync(join(tmpdir(), 'ai1-trigger-'));
  return new Promise((resolvePromise) => {
    const claudeProcess = spawn('claude', ['-p', phraseText, '--plugin-dir', pluginDirectory, '--output-format', 'stream-json', '--verbose', '--no-session-persistence'], { cwd: scratchDirectory, stdio: ['ignore', 'pipe', 'ignore'] });
    const calledSkills = [];
    let otherToolCalls = 0;
    let pendingOutput = '';
    const finish = (outcome) => {
      clearTimeout(timeoutHandle);
      claudeProcess.kill();
      rmSync(scratchDirectory, { recursive: true, force: true });
      resolvePromise({ calledSkills, outcome });
    };
    const timeoutHandle = setTimeout(() => finish('timeout'), RUN_TIMEOUT_MILLISECONDS);
    claudeProcess.on('error', () => finish('claude not found'));
    claudeProcess.on('close', () => finish('ended'));
    claudeProcess.stdout.on('data', (outputChunk) => {
      pendingOutput += outputChunk;
      const completeLines = pendingOutput.split('\n');
      pendingOutput = completeLines.pop();
      for (const eventLine of completeLines) {
        let streamEvent;
        try { streamEvent = JSON.parse(eventLine); } catch { continue; }
        for (const contentBlock of streamEvent.message?.content ?? []) {
          if (contentBlock.type !== 'tool_use') continue;
          if (contentBlock.name === 'Skill') {
            calledSkills.push(String(contentBlock.input?.skill ?? ''));
            return finish('skill called');
          }
          if (++otherToolCalls >= MAX_OTHER_TOOL_CALLS) return finish('other work');
        }
        if (streamEvent.type === 'result') return finish(streamEvent.is_error ? `error: ${streamEvent.result}` : 'ended');
      }
    });
  });
}

const [skillFolder, phrasesFilePath] = process.argv.slice(2);
if (!skillFolder || !phrasesFilePath) {
  console.error('usage: trigger-check.mjs <skill-folder> <phrases-file> [--plugin-dir <path>] [--runs <n>]');
  process.exit(2);
}
const pluginDirectory = resolve(readOption('--plugin-dir', process.cwd()));
const runsPerPhrase = Number(readOption('--runs', '1'));
const phrases = readPhrases(phrasesFilePath);
let correctRuns = 0;
let failedRuns = 0;
for (const { phraseText, shouldLoad } of phrases) {
  for (let runNumber = 1; runNumber <= runsPerPhrase; runNumber++) {
    const { calledSkills, outcome } = await runPhrase(phraseText, pluginDirectory);
    if (outcome.startsWith('error') || outcome === 'claude not found' || outcome === 'timeout') {
      failedRuns++;
      console.log(`ERR  ${shouldLoad ? '+' : '-'} ${phraseText}  [${outcome}]`);
      continue;
    }
    const loaded = calledSkills.some((skillName) => skillName.replace(/^ai1:/, '') === skillFolder);
    const isCorrect = loaded === shouldLoad;
    if (isCorrect) correctRuns++;
    console.log(`${isCorrect ? 'ok  ' : 'MISS'} ${shouldLoad ? '+' : '-'} ${phraseText}  [${calledSkills.join(', ') || 'no skill'}; ${outcome}]`);
  }
}
console.log(`${correctRuns}/${phrases.length * runsPerPhrase - failedRuns} runs as expected${failedRuns ? `, ${failedRuns} did not run (see ERR lines)` : ''}`);
if (failedRuns) process.exitCode = 1;
