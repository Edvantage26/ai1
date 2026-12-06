import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeLastStep, watchDelegations } from '../src/delegate/delegate-watch.mjs';

function createState() {
  const workspaceRoot = realpathSync(mkdtempSync(join(tmpdir(), 'ai1-watch-')));
  const environment = { CLAUDE_PLUGIN_DATA: join(workspaceRoot, '.plugin-data'), CLAUDE_CONFIG_DIR: join(workspaceRoot, '.claude') };
  const delegationsDirectory = join(environment.CLAUDE_PLUGIN_DATA, 'state', 'delegations');
  mkdirSync(delegationsDirectory, { recursive: true });
  const writeRecord = (delegationRecord) => writeFileSync(join(delegationsDirectory, `${delegationRecord.session_id}.json`), JSON.stringify(delegationRecord));
  return { workspaceRoot, environment, writeRecord };
}

test('the last step of a transcript is its last tool call in a few words', () => {
  const transcriptText = [
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/repo/a.py' } }] } }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'running tests' }, { type: 'tool_use', name: 'Bash', input: { command: 'pytest -q', description: 'Run the test suite' } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } }),
  ].join('\n');
  assert.equal(describeLastStep(transcriptText), 'Bash: Run the test suite');
  assert.equal(describeLastStep('not json\n'), null);
});

test('watch tells the conversation in charge each status change and a heartbeat of what its runs do, and ends when none runs', () => {
  const { workspaceRoot, environment, writeRecord } = createState();
  const startMilliseconds = Date.now();
  const startedAt = new Date(startMilliseconds).toISOString();
  const ownRun = { session_id: 'run-1', caller_session_id: 'caller', brief_path: '/x/handoffs/build-p.md', status: 'running', started_at: startedAt, updated_at: startedAt };
  writeRecord(ownRun);
  writeRecord({ session_id: 'run-other', caller_session_id: 'someone-else', brief_path: '/x/other.md', status: 'running', started_at: startedAt, updated_at: startedAt });
  const transcriptDirectory = join(environment.CLAUDE_CONFIG_DIR, 'projects', 'engine');
  mkdirSync(transcriptDirectory, { recursive: true });
  writeFileSync(join(transcriptDirectory, 'run-1.jsonl'), `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { description: 'Run the test suite' } }] } })}\n`);
  const writtenLines = [];
  let clockMilliseconds = startMilliseconds;
  let pollCount = 0;
  const exitCode = watchDelegations({
    callerSessionId: 'caller', heartbeatMinutes: 15, environment, writeLine: (lineText) => writtenLines.push(lineText), now: () => clockMilliseconds,
    sleep: () => {
      pollCount += 1;
      clockMilliseconds += 10 * 60_000;
      if (pollCount === 3) writeRecord({ ...ownRun, status: 'needs-input', question: 'Approve the design?' });
    },
  });
  assert.equal(exitCode, 0);
  assert.match(writtenLines[0], /^build-p\.md: running 20 min, last activity \d+ min ago, last step Bash: Run the test suite$/, 'a heartbeat after the interval');
  assert.equal(writtenLines[1], 'build-p.md (run-1): needs-input - Approve the design?');
  assert.match(writtenLines.at(-1), /no delegation of this conversation is running now/);
  assert.ok(!writtenLines.some((lineText) => lineText.includes('other.md')), 'only this conversation\'s delegations');
  assert.ok(workspaceRoot);
});

test('watch with nothing running says so and ends at once', () => {
  const { environment } = createState();
  const writtenLines = [];
  assert.equal(watchDelegations({ callerSessionId: 'caller', environment, writeLine: (lineText) => writtenLines.push(lineText), sleep: () => assert.fail('no polling') }), 0);
  assert.match(writtenLines[0], /no running delegation/);
});
