import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shortHash } from '../src/core/session-state.mjs';
import { digestTranscript, rankSessionsByFriction, runRetroCommand } from '../src/cli/retro-command.mjs';

const transcriptEvents = [
  { type: 'user', timestamp: '2026-12-07T10:00:00Z', message: { content: 'fix the export' } },
  { type: 'assistant', timestamp: '2026-12-07T10:01:00Z', message: { content: [{ type: 'text', text: 'Done.' }, { type: 'tool_use', name: 'Skill', input: { skill: 'ai1:verify-debug-systematically' } }] } },
  { type: 'user', isMeta: true, timestamp: '2026-12-07T10:02:00Z', message: { content: 'Stop hook feedback:\nai1/okf-upkeep: OKF: record it' } },
  { type: 'user', timestamp: '2026-12-07T10:03:00Z', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ai1/danger: [rm-recursive-force] asks' }] } },
  { type: 'user', timestamp: '2026-12-07T10:03:30Z', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'plain output' }] } },
  { type: 'assistant', isSidechain: true, timestamp: '2026-12-07T10:04:00Z', message: { content: [{ type: 'text', text: 'subagent text' }] } },
];

test('ai1 retro digest: the person, ai1\'s hook messages and the agent, one line each, subagents left out', () => {
  assert.deepEqual(digestTranscript(transcriptEvents).split('\n'), [
    '12-07T10:00 PERSON: fix the export',
    '12-07T10:01 AGENT: Done.',
    '12-07T10:01 AGENT-TOOL Skill: {"skill":"ai1:verify-debug-systematically"}',
    '12-07T10:02 HOOK: ai1/okf-upkeep: OKF: record it',
    '12-07T10:03 HOOK: ai1/danger: [rm-recursive-force] asks',
  ]);
});

test('ai1 retro: sessions ranked by blocks, refusals, asks and bypasses, with a digest of each written locally', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const logEntry = (session, module, decision, reason) => ({ at: '2026-12-07T10:00:00Z', session, event: 'Stop', module, decision, ...(reason ? { reason } : {}) });
  const repoLogs = [{ name: 'shop', entries: [
    logEntry('calm', 'okf-upkeep', 'allow'),
    logEntry('busy', 'okf-upkeep', 'block', 'investigation'), logEntry('busy', 'okf-upkeep', 'block', 'investigation'),
    logEntry('some', 'sizing-gate', 'allow', 'bypass-plan-moved'),
    { ...logEntry('old', 'danger', 'ask'), at: '2026-11-01T00:00:00Z' },
  ] }];
  assert.deepEqual(rankSessionsByFriction(repoLogs, { now }).map((rankedSession) => [rankedSession.session, rankedSession.friction, rankedSession.modules]), [
    ['busy', 2, { 'okf-upkeep:investigation': 2 }],
    ['some', 1, { 'sizing-gate:bypass-plan-moved': 1 }],
  ]);

  const homeDirectory = mkdtempSync(join(tmpdir(), 'ai1-home-'));
  const stateDirectory = join(homeDirectory, '.claude', 'plugins', 'data', 'ai1-ai1', 'state');
  mkdirSync(stateDirectory, { recursive: true });
  writeFileSync(join(stateDirectory, `decisions-${shortHash('/work/shop')}.jsonl`), repoLogs[0].entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  writeFileSync(join(stateDirectory, `decisions-${shortHash('/work/shop')}.repo`), JSON.stringify({ name: 'shop', path: '/work/shop' }));
  const projectFolder = join(homeDirectory, '.claude', 'projects', '-work-shop');
  mkdirSync(projectFolder, { recursive: true });
  writeFileSync(join(projectFolder, 'busy.jsonl'), transcriptEvents.map((transcriptEvent) => JSON.stringify(transcriptEvent)).join('\n') + '\n');
  const outputDirectory = join(homeDirectory, 'retro');
  const retroText = runRetroCommand({ outputDirectory, environment: {}, homeDirectory, now });
  assert.match(retroText, /shop busy: 2 \(okf-upkeep:investigation 2\)/);
  assert.doesNotMatch(retroText, /shop some:/, 'a session without a transcript gets no digest');
  assert.match(readFileSync(join(outputDirectory, 'shop__busy.txt'), 'utf8'), /HOOK: ai1\/okf-upkeep/);
  assert.equal(existsSync(join(outputDirectory, 'summary.txt')), true);
});
