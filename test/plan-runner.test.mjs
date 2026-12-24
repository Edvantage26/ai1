import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runHookEvent } from '../src/core/dispatcher.mjs';
import { recordApproval } from '../src/sizing/sizing-work.mjs';
import { readPlanSteps, findNextStep, isRunThroughPlan } from '../src/sizing/plan-steps.mjs';
import { listDispatchedPreflightReports } from '../src/sizing/preflight-report.mjs';
import { pausePlan } from '../src/cli/verify-run.mjs';
import { readContextTokens } from '../src/core/transcript-scan.mjs';
import { createTemporaryProject } from './helpers.mjs';

const SLUG = 'billing-export';
const PLAN_RELATIVE_PATH = join('.ai1', 'work', SLUG, 'plan.md');
const ONLY_SIZING_STOP = { version: 2, features: { okf: false, verify: false, later: false, storyboard: false, reuse: false, delegate: false, sizing: true } };

function buildPlanText({ run = 'through', status = 'approved', ticked = [], consentStep = 0, preflightStep = 0, preflightStepText = 'Step number', size = '' } = {}) {
  const stepLines = [1, 2, 3, 4].map((stepNumber) => `- [${ticked.includes(stepNumber) ? 'x' : ' '}] ${stepNumber}. ${stepNumber === consentStep ? '(consent) ' : ''}${stepNumber === preflightStep ? `(consent) (preflight) ${preflightStepText}` : 'Step number'} ${stepNumber}`);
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

test('plan-runner: after ai1 plan-pause, turns continued by another hook do not bring a preflight block back until a step is ticked (issue #15)', () => {
  const run = createRun({ preflightStep: 3 });
  run.tick(1, 2);
  assert.equal(run.stop().decision, 'block');
  pausePlan(run.projectRoot, SLUG, 'the person waived the audit', { ...run.environment, CLAUDE_CODE_SESSION_ID: 'session-1' });
  for (let continuedStop = 1; continuedStop <= 5; continuedStop += 1) {
    run.addToolCall();
    assert.notEqual(run.stop(true)?.decision, 'block', `continued stop ${continuedStop}`);
  }
  // A step ticked lifts the pause: the run (step 4) is enforced again.
  run.tick(1, 2, 3);
  assert.equal(run.stop(true).decision, 'block');
});

test('plan-runner: ai1 plan-pause lets stops through until a step is ticked, then the run is enforced again [plan-run-through:S3]', () => {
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

// A plan whose step 2 is the costly one, step 1 ticked, and helpers to write its audit report and dispatch the auditor.
function createPreflightRun(planOptions = {}) {
  const run = createRun({ preflightStep: 2, ...planOptions });
  run.tick(1);
  const reportPath = join(run.projectRoot, '.ai1', 'work', SLUG, 'preflight-2.md');
  run.writeReport = (verdictLine = 'Verdict: ready with fixes') => writeFileSync(reportPath, `Step: 2. (consent) (preflight) Step number 2\n${verdictLine}\n\n## Auditor\nraw output\n\n## Sorting\n- accepted\n`);
  run.dispatchAuditor = (reportKey = `${SLUG}/preflight-2.md`, stepText = '2. (consent)   (preflight) Step number 2') => run.addToolCall('Agent', { description: 'Pre-flight audit', prompt: `Audit this step of the plan:\n${stepText}\nReport for .ai1/work/${reportKey}; read-only.` });
  return run;
}

test('plan-steps: a (preflight) step is also a consent step', () => {
  const planSteps = readPlanSteps(buildPlanText({ preflightStep: 3, consentStep: 2 }));
  assert.deepEqual(planSteps.map((planStep) => planStep.isPreflight), [false, false, true, false]);
  assert.deepEqual(planSteps.map((planStep) => planStep.isConsent), [false, true, true, false]);
  assert.equal(readPlanSteps('# Steps\n- [ ] 1. (preflight) run the paid batch\n')[0].isConsent, true);
});

test('preflight-report: reads the report paths named by subagent dispatches, Windows separators too', () => {
  const toolUseEvent = (toolName, toolInput) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name: toolName, input: toolInput }] } });
  assert.deepEqual(listDispatchedPreflightReports([
    toolUseEvent('Agent', { prompt: 'Write .ai1/work/backfill/preflight-3.md' }),
    toolUseEvent('Task', { prompt: 'see .ai1\\work\\migrate-db\\preflight-1.md' }),
    toolUseEvent('Bash', { command: 'cat .ai1/work/backfill/preflight-4.md', prompt: 'backfill/preflight-4.md' }),
  ]).map((dispatch) => dispatch.reportKey), ['backfill/preflight-3.md', 'migrate-db/preflight-1.md']);
});

test('plan-runner: a (preflight) step without an audit report blocks the stop and names the skill [preflight-audit:S1]', () => {
  const run = createPreflightRun();
  const hookOutput = run.stop();
  assert.equal(hookOutput.decision, 'block');
  assert.match(hookOutput.reason, /Step 2 of plan `billing-export` is marked \(preflight\)/);
  assert.match(hookOutput.reason, /\/ai1:verify-preflight-audit/);
  assert.match(hookOutput.reason, /there is no audit report yet/);
  assert.match(hookOutput.reason, /ai1 plan-pause billing-export/);
});

test('plan-runner: a (preflight) step blocks also in an approved plan without run: through [preflight-audit:S1b]', () => {
  const run = createPreflightRun({ run: '' });
  assert.equal(run.stop().decision, 'block');
  run.writeReport();
  run.dispatchAuditor();
  assert.notEqual(run.stop(true)?.decision, 'block');
  // Without run: through, other steps are not held: once step 2 is ticked, the agent may stop.
  run.tick(1, 2);
  assert.notEqual(run.stop()?.decision, 'block');
});

test('plan-runner: a valid audit report lets the stop through like any consent step [preflight-audit:S2]', () => {
  const run = createPreflightRun();
  assert.equal(run.stop().decision, 'block');
  run.dispatchAuditor();
  run.writeReport();
  assert.notEqual(run.stop(true)?.decision, 'block');
});

test('plan-runner: a report with no auditor dispatch, no verdict or for an edited step does not count [preflight-audit:S2]', () => {
  const noDispatch = createPreflightRun();
  noDispatch.writeReport();
  assert.match(noDispatch.stop().reason, /no auditor subagent was dispatched/);
  const otherReportDispatched = createPreflightRun();
  otherReportDispatched.dispatchAuditor(`${SLUG}/preflight-3.md`);
  otherReportDispatched.writeReport();
  assert.match(otherReportDispatched.stop().reason, /no auditor subagent was dispatched/);
  const noVerdict = createPreflightRun();
  noVerdict.dispatchAuditor();
  noVerdict.writeReport('All good');
  assert.match(noVerdict.stop().reason, /no `Verdict:` line/);
  const editedStep = createPreflightRun();
  editedStep.dispatchAuditor();
  editedStep.writeReport();
  assert.notEqual(editedStep.stop()?.decision, 'block');
  // The audit's fix changes the step: the old report no longer counts.
  editedStep.addToolCall('Edit', { file_path: editedStep.planPath });
  writeFileSync(editedStep.planPath, buildPlanText({ preflightStep: 2, preflightStepText: 'Pilot on 50 rows, then', ticked: [1] }));
  const editedOutput = editedStep.stop(true);
  assert.equal(editedOutput.decision, 'block');
  assert.match(editedOutput.reason, /no auditor prompt quotes the step as it reads now/);
  // A new audit of the step as it reads now lets it through again.
  editedStep.dispatchAuditor(undefined, '2. (consent) (preflight) Pilot on 50 rows, then 2');
  assert.notEqual(editedStep.stop(true)?.decision, 'block');
});

test('plan-runner: a (preflight) step without an audit lets the agent stop after the stall limit and tells the person [preflight-audit:S1]', () => {
  const run = createPreflightRun();
  assert.equal(run.stop().decision, 'block');
  for (let stallNumber = 1; stallNumber <= 3; stallNumber += 1) assert.equal(run.stop(true).decision, 'block', `stall ${stallNumber}`);
  const stalledOutput = run.stop(true);
  assert.notEqual(stalledOutput?.decision, 'block');
  assert.match(stalledOutput.systemMessage, /step 2 of 4, marked \(preflight\), without a valid independent audit/);
});

test('plan-runner: a step marked (consent) only asks for no audit [preflight-audit:S3]', () => {
  const run = createRun({ consentStep: 2 });
  run.tick(1);
  assert.notEqual(run.stop()?.decision, 'block');
  const withoutRunThrough = createRun({ consentStep: 2, run: '' });
  withoutRunThrough.tick(1);
  assert.notEqual(withoutRunThrough.stop()?.decision, 'block');
});
