import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runHookEvent } from '../src/core/dispatcher.mjs';
import { recordApproval } from '../src/sizing/sizing-work.mjs';
import { readPlanSteps, findNextStep, isRunThroughPlan } from '../src/sizing/plan-steps.mjs';
import { pausePlan } from '../src/cli/verify-run.mjs';
import { readContextTokens } from '../src/core/transcript-scan.mjs';
import { createTemporaryProject } from './helpers.mjs';

const SLUG = 'billing-export';
const PLAN_RELATIVE_PATH = join('.ai1', 'work', SLUG, 'plan.md');
const ONLY_SIZING_STOP = { version: 2, features: { okf: false, verify: false, later: false, storyboard: false, reuse: false, delegate: false, sizing: true } };

function buildPlanText({ run = 'through', status = 'approved', ticked = [], consentStep = 0, size = '' } = {}) {
  const stepLines = [1, 2, 3, 4].map((stepNumber) => `- [${ticked.includes(stepNumber) ? 'x' : ' '}] ${stepNumber}. ${stepNumber === consentStep ? '(consent) ' : ''}Step number ${stepNumber}`);
  return [
    '---', 'title: Billing export', `status: ${status}`, ...(run ? [`run: ${run}`] : []), ...(size ? [`size: ${size}`] : []), '---', '',
    '# Goal', 'Export invoices.', '', '# Steps', '## Phase 1', ...stepLines.slice(0, 2), '## Phase 2', ...stepLines.slice(2), '', '# Risks', '- [ ] not a step', '',
  ].join('\n');
}

// A repo with an approved plan written by session-1 (its transcript shows the Write), and helpers to drive Stop.
function createRun(planOptions = {}, { approve = true } = {}) {
  const projectRoot = createTemporaryProject(ONLY_SIZING_STOP);
  const environment = { CLAUDE_PLUGIN_DATA: mkdtempSync(join(tmpdir(), 'ai1-data-')) };
  const options = { environment, homeDirectory: mkdtempSync(join(tmpdir(), 'ai1-home-')), reportInternalError: (errorMessage) => { throw new Error(errorMessage); } };
  const planPath = join(projectRoot, PLAN_RELATIVE_PATH);
  mkdirSync(join(projectRoot, '.ai1', 'work', SLUG), { recursive: true });
  writeFileSync(planPath, buildPlanText(planOptions));
  if (approve) recordApproval(projectRoot, environment, PLAN_RELATIVE_PATH);
  const transcriptPath = join(options.homeDirectory, 'session-1.jsonl');
  let toolIndex = 0;
  const addToolCall = (toolName = 'Bash', toolInput = { command: 'ls' }) => {
    toolIndex += 1;
    appendFileSync(transcriptPath, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `tool-${toolIndex}`, name: toolName, input: toolInput }] } })}\n`);
  };
  addToolCall('Write', { file_path: planPath, content: '...' });
  const stop = (isContinuation = false) => runHookEvent('Stop', { session_id: 'session-1', cwd: projectRoot, transcript_path: transcriptPath, stop_hook_active: isContinuation }, options);
  const tick = (...stepNumbers) => writeFileSync(planPath, buildPlanText({ ...planOptions, ticked: stepNumbers }));
  return { projectRoot, environment, options, planPath, stop, tick, addToolCall };
}

test('plan-steps: reads the steps of the Steps section across phase headings, with consent marks and the run mode', () => {
  const planText = buildPlanText({ ticked: [1], consentStep: 3 });
  const planSteps = readPlanSteps(planText);
  assert.equal(planSteps.length, 4);
  assert.deepEqual(planSteps.map((planStep) => planStep.isDone), [true, false, false, false]);
  assert.deepEqual(planSteps.map((planStep) => planStep.isConsent), [false, false, true, false]);
  assert.deepEqual(findNextStep(planSteps), { stepNumber: 2, step: planSteps[1] });
  assert.equal(findNextStep(readPlanSteps(buildPlanText({ ticked: [1, 2, 3, 4] }))), null);
  assert.equal(isRunThroughPlan(planText), true);
  assert.equal(isRunThroughPlan(buildPlanText({ run: '' })), false);
  assert.equal(readPlanSteps('# Steps\n```\n- [ ] fenced\n```\n- [X] real\n').length, 1);
});

test('plan-runner: blocks the stop of a run-through plan with the next step [plan-run-through:S1]', () => {
  const run = createRun();
  run.tick(1);
  const hookOutput = run.stop();
  assert.equal(hookOutput.decision, 'block');
  assert.match(hookOutput.reason, /next is step 2 of 4: 2\. Step number 2/);
  assert.match(hookOutput.reason, /ai1 plan-pause billing-export/);
});

test('plan-runner: lets the agent stop when the next step is a consent step [plan-run-through:S2]', () => {
  const run = createRun({ consentStep: 2 });
  run.tick(1);
  assert.notEqual(run.stop()?.decision, 'block');
});

test('plan-runner: at a consent stop with a large context, offers /compact to the person once per step', () => {
  const run = createRun({ consentStep: 2 });
  run.tick(1);
  const transcriptPath = join(run.options.homeDirectory, 'session-1.jsonl');
  const addUsage = (cachedTokens) => appendFileSync(transcriptPath, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'done' }], usage: { input_tokens: 10, cache_read_input_tokens: cachedTokens, cache_creation_input_tokens: 500, output_tokens: 40 } } })}\n`);
  addUsage(20_000);
  const smallContextOutput = run.stop();
  assert.notEqual(smallContextOutput?.decision, 'block');
  assert.doesNotMatch(smallContextOutput?.systemMessage || '', /compact/);
  addUsage(140_000);
  const largeContextOutput = run.stop();
  assert.notEqual(largeContextOutput?.decision, 'block');
  assert.match(largeContextOutput.systemMessage, /step 2 of 4.*about 141k tokens.*`\/compact`.*not `\/clear`/s);
  assert.doesNotMatch(run.stop()?.systemMessage || '', /compact/, 'once per consent step');
});

test('transcript-scan: reads the context size from the last model call, null without usage', () => {
  const transcriptPath = join(mkdtempSync(join(tmpdir(), 'ai1-usage-')), 'session.jsonl');
  writeFileSync(transcriptPath, `${JSON.stringify({ type: 'user', message: { content: 'hi' } })}\n`);
  assert.equal(readContextTokens(transcriptPath), null);
  assert.equal(readContextTokens(join(tmpdir(), 'no-such-transcript.jsonl')), null);
  appendFileSync(transcriptPath, `${JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 5, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200 } } })}\n`);
  appendFileSync(transcriptPath, `${JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 7, cache_read_input_tokens: 3000 } } })}\n`);
  assert.equal(readContextTokens(transcriptPath), 3007);
});

test('plan-runner: ai1 plan-pause lets one stop through, then the run is enforced again [plan-run-through:S3]', () => {
  const run = createRun();
  run.tick(1);
  assert.equal(run.stop().decision, 'block');
  assert.throws(() => pausePlan(run.projectRoot, SLUG, 'npm test fails on a flaky port', { ...run.environment }), /CLAUDE_CODE_SESSION_ID/);
  pausePlan(run.projectRoot, SLUG, 'npm test fails on a flaky port', { ...run.environment, CLAUDE_CODE_SESSION_ID: 'session-1' });
  assert.match(readFileSync(join(run.projectRoot, '.ai1', 'work', SLUG, 'progress.md'), 'utf8'), /paused: npm test fails on a flaky port/);
  run.addToolCall();
  assert.notEqual(run.stop(true)?.decision, 'block');
  // The person answers, the agent goes on and ticks a step: stopping is blocked again.
  run.tick(1, 2);
  assert.equal(run.stop().decision, 'block');
});

test('plan-runner: three blocks with no progress and no tool call let the agent stop, and the person is told [plan-run-through:S4]', () => {
  const run = createRun();
  run.tick(1);
  assert.equal(run.stop().decision, 'block');
  for (let stallNumber = 1; stallNumber <= 3; stallNumber += 1) assert.equal(run.stop(true).decision, 'block', `stall ${stallNumber}`);
  const stalledOutput = run.stop(true);
  assert.notEqual(stalledOutput?.decision, 'block');
  assert.match(stalledOutput.systemMessage, /stalled at step 2 of 4/);
});

test('plan-runner: a long step with tool calls never counts as a stall [plan-run-through:S4]', () => {
  const run = createRun();
  run.tick(1);
  assert.equal(run.stop().decision, 'block');
  for (let blockNumber = 1; blockNumber <= 6; blockNumber += 1) {
    run.addToolCall();
    assert.equal(run.stop(true).decision, 'block', `block ${blockNumber}`);
  }
});

test('plan-runner: never blocks a plan without run: through, not approved, sent back to ready, done, a plan task or another session\'s [plan-run-through:S5]', () => {
  for (const [planOptions, runOptions] of [
    [{ run: '' }, {}],
    [{}, { approve: false }],
    [{ status: 'ready' }, {}],
    [{ status: 'done' }, {}],
    [{ size: 'plan', status: 'active' }, {}],
  ]) {
    const run = createRun(planOptions, runOptions);
    run.tick(1);
    assert.notEqual(run.stop()?.decision, 'block', JSON.stringify({ planOptions, runOptions }));
  }
  const otherSession = createRun();
  otherSession.tick(1);
  const otherTranscriptPath = join(otherSession.options.homeDirectory, 'session-2.jsonl');
  writeFileSync(otherTranscriptPath, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'other-1', name: 'Bash', input: { command: 'ls' } }] } })}\n`);
  const otherOutput = runHookEvent('Stop', { session_id: 'session-2', cwd: otherSession.projectRoot, transcript_path: otherTranscriptPath }, otherSession.options);
  assert.notEqual(otherOutput?.decision, 'block');
});

test('plan-runner: every step ticked asks once to close the plan with ai1 plan-done [plan-run-through:S6]', () => {
  const run = createRun();
  run.tick(1, 2, 3, 4);
  const hookOutput = run.stop();
  assert.equal(hookOutput.decision, 'block');
  assert.match(hookOutput.reason, /ai1 plan-done billing-export/);
  assert.notEqual(run.stop(true)?.decision, 'block');
});

test('plan-runner: a turn the person started with no progress may end; ticking a step puts the run back on [plan-run-through:S7]', () => {
  const run = createRun();
  run.tick(1);
  assert.equal(run.stop().decision, 'block');
  // The person asks "¿qué hace X?": the agent reads a file and answers, without touching the plan.
  run.addToolCall('Read', { file_path: 'src/app.js' });
  assert.notEqual(run.stop(false)?.decision, 'block');
  // The person says "sigue": the agent does step 2 and ticks it.
  run.addToolCall();
  run.tick(1, 2);
  const hookOutput = run.stop(false);
  assert.equal(hookOutput.decision, 'block');
  assert.match(hookOutput.reason, /next is step 3 of 4/);
});
