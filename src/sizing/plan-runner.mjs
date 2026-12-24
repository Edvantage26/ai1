// plan-runner (Stop, feature `sizing`): an approved deep plan of this session with `run: through` in its
// frontmatter runs to the end. While it has unticked steps, the agent cannot end its turn; it is told the
// next step instead. The only ways to stop are the agreed ones:
// - the next unticked step is marked `(consent)` (the person decides it);
// - the agent ran `ai1 plan-pause <slug> "<why>"` (a check it cannot fix, an action not in the plan);
// - every step is ticked (it is asked once to close the plan with `ai1 plan-done`).
// Not the agent saying "done" (ralph-loop's promise): the plan's own checklist decides.
// Guards against dragging and looping:
// - a turn the person started (`stop_hook_active` false) with no progress since the previous Stop is let
//   through: the agent answered a question or the person said "wait"; once it ticks a step, the run is on again;
// - a pause lasts until a step of the plan is ticked, not one stop only: a turn continued by another hook
//   (the verify gate, a reminder) would otherwise bring the block back right after the pause (issue #15);
// - in turns continued by this hook, 3 blocks in a row with no progress and no tool call are a stall: the
//   agent may stop and the person is told. A long step with tool calls never counts as a stall.
// Progress is a step ticked or `progress.md` written (`ai1 step-done`) since the previous Stop.
// At a `(consent)` stop with a large context, the person is told once per step that `/compact` is safe
// there: the session keeps its id, so the plan and its progress come back and the run goes on. Not
// `/clear`: a new session loses the run. A long context degrades the model before it fills the window.
// A `(preflight)` step (costly or irreversible) of any approved deep plan of this session, run-through or
// not, is a consent step the agent may stop at only once a valid independent audit report exists
// (see preflight-report.mjs); otherwise it is blocked with the same exits (pause, person-started turn
// with no progress, stall). Writing the report counts as progress.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { allowDecision, blockDecision, noticeDecision } from '../core/hook-io.mjs';
import { resolveStateDirectory, sessionStatePath, readStateJson, writeStateText } from '../core/session-state.mjs';
import { readNewTranscriptEvents, readContextTokens, eventContentBlocks, TOOL_USE_MARKER } from '../core/transcript-scan.mjs';
import { listPlanRoots, listWorkPlans, readApprovals, isPlanApproved, readSessionPlanSlugs } from './sizing-work.mjs';
import { readPlanSteps, findNextStep, isRunThroughPlan } from './plan-steps.mjs';
import { findPreflightReportProblem, listDispatchedPreflightReports, preflightReportName } from './preflight-report.mjs';

const MODULE_ID = 'plan-runner';
export const MAX_STALLED_BLOCKS = 3;
// Half of the usual 200k window, and already deep into a 1M one: where long-context studies see answers degrade.
export const COMPACT_OFFER_TOKENS = 100_000;

function pauseStatePath(sessionId, sharedRoot, environment) {
  return sessionStatePath(resolveStateDirectory(environment), sessionId, sharedRoot, 'plan-pause');
}

// `ai1 plan-pause`: this session's stops are let through for that plan until one of its steps is ticked.
export function recordPlanPause(sessionId, sharedRoot, planSlug, pauseReason, environment, pausedAt = new Date().toISOString()) {
  const statePath = pauseStatePath(sessionId, sharedRoot, environment);
  const pauses = readStateJson(statePath);
  pauses[planSlug] = { at: pausedAt, why: pauseReason };
  writeStateText(statePath, JSON.stringify(pauses));
}

// The pause recorded for the plan, removed as it is read (decideForPlan keeps it in the runner state), or null.
function takePlanPause(sessionId, sharedRoot, planSlug, environment) {
  const statePath = pauseStatePath(sessionId, sharedRoot, environment);
  const pauses = readStateJson(statePath);
  if (!pauses[planSlug]) return null;
  const planPause = pauses[planSlug];
  delete pauses[planSlug];
  writeStateText(statePath, JSON.stringify(pauses));
  return planPause;
}

// The latest write to `progress.md` or a pre-flight audit report of the plan.
function progressModifiedMilliseconds(planPath) {
  const planDirectory = dirname(planPath);
  const progressFiles = ['progress.md', ...readdirSync(planDirectory).filter((fileName) => /^preflight-\d+\.md$/.test(fileName))];
  return Math.max(0, ...progressFiles.map((fileName) => join(planDirectory, fileName)).filter(existsSync).map((filePath) => statSync(filePath).mtimeMs));
}

// The tool calls since the previous scan; remembers the pre-flight reports named by subagent dispatches.
function countNewToolCalls(transcriptPath, runnerState) {
  const scanState = { offset: runnerState.offset || 0 };
  const newTranscript = readNewTranscriptEvents(transcriptPath, scanState, [TOOL_USE_MARKER]);
  if (!newTranscript) return 0;
  runnerState.offset = scanState.offset;
  runnerState.preflightDispatches = [...(runnerState.preflightDispatches || []), ...listDispatchedPreflightReports(newTranscript.events)];
  return newTranscript.events.reduce((callCount, transcriptEvent) => callCount + eventContentBlocks(transcriptEvent, 'tool_use').length, 0);
}

export function buildRunReason(planSlug, stepNumber, stepCount, stepText) {
  return `Plan \`${planSlug}\` runs through (run: through): next is step ${stepNumber} of ${stepCount}: ${stepText}\n`
    + 'Go on without asking the person. Stop only at a `(consent)` step; if a check fails and you cannot fix it, '
    + `or the next action is not in the plan, run \`ai1 plan-pause ${planSlug} "<why>"\` and tell the person why.`;
}

export function buildPreflightReason(planSlug, stepNumber, stepText, preflightProblem) {
  return `Step ${stepNumber} of plan \`${planSlug}\` is marked (preflight): ${stepText}\n`
    + `Before stopping for the person's consent, run /ai1:verify-preflight-audit for it (${preflightProblem}). `
    + `The report goes to \`${preflightReportName(stepNumber)}\` next to the plan, with a \`Verdict:\` line, written from a fresh auditor `
    + `subagent whose prompt names \`${planSlug}/${preflightReportName(stepNumber)}\` and quotes the step's first line as it reads now. `
    + `If the person waived the audit, run \`ai1 plan-pause ${planSlug} "<why>"\`.`;
}

// True when this stop is the (MAX_STALLED_BLOCKS + 1)th in a row with no progress and no tool call.
function isStalledStop(planState, isContinuation, madeProgress, newToolCalls) {
  if (!isContinuation || madeProgress || newToolCalls > 0) return false;
  planState.stalls = (planState.stalls || 0) + 1;
  if (planState.stalls <= MAX_STALLED_BLOCKS) return false;
  planState.stalls = 0;
  return true;
}

// The decision for one plan, updating its entry of the runner state. `findPreflightProblem(stepNumber,
// stepText)` says why the audit report of a `(preflight)` step does not let the stop through, or null.
export function decideForPlan({ planSlug, planText, progressMilliseconds, planState, isContinuation, newToolCalls, pause, contextTokens = null, isRunThrough = true, findPreflightProblem = () => null }) {
  const planSteps = readPlanSteps(planText);
  const tickedCount = planSteps.filter((planStep) => planStep.isDone).length;
  const hasSnapshot = planState.tickedCount !== undefined;
  const madeProgress = !hasSnapshot || planState.tickedCount !== tickedCount || planState.progressMilliseconds !== progressMilliseconds;
  planState.tickedCount = tickedCount;
  planState.progressMilliseconds = progressMilliseconds;
  if (madeProgress || newToolCalls > 0) planState.stalls = 0;
  if (pause) planState.pausedAtTickedCount = tickedCount;
  if (planState.pausedAtTickedCount === tickedCount) { planState.stalls = 0; return allowDecision(); }
  delete planState.pausedAtTickedCount;
  const nextStep = findNextStep(planSteps);
  if (!isRunThrough && !nextStep?.step.isPreflight) return allowDecision();
  if (nextStep?.step.isPreflight) {
    const preflightProblem = findPreflightProblem(nextStep.stepNumber, nextStep.step.text);
    if (preflightProblem) {
      if (!isContinuation && !madeProgress) return allowDecision();
      if (isStalledStop(planState, isContinuation, madeProgress, newToolCalls)) {
        return noticeDecision(MODULE_ID, `plan \`${planSlug}\` stopped at step ${nextStep.stepNumber} of ${planSteps.length}, marked (preflight), without a valid independent audit: ${preflightProblem}.`);
      }
      return blockDecision(MODULE_ID, buildPreflightReason(planSlug, nextStep.stepNumber, nextStep.step.text, preflightProblem));
    }
  }
  if (!nextStep) {
    if (planState.finishAsked || planSteps.length === 0) return allowDecision();
    planState.finishAsked = true;
    return blockDecision(MODULE_ID, `Every step of plan \`${planSlug}\` is ticked: close it with \`ai1 plan-done ${planSlug}\` (scenarios and verify), then report to the person.`);
  }
  if (nextStep.step.isConsent) {
    planState.stalls = 0;
    if (contextTokens === null || contextTokens < COMPACT_OFFER_TOKENS || planState.compactOfferedStep === nextStep.stepNumber) return allowDecision();
    planState.compactOfferedStep = nextStep.stepNumber;
    return noticeDecision(MODULE_ID, `plan \`${planSlug}\` waits for your consent at step ${nextStep.stepNumber} of ${planSteps.length} and the context holds about ${Math.round(contextTokens / 1000)}k tokens: `
      + 'a good moment to run `/compact` before going on; the plan and its progress come back after it (not `/clear`: it starts a new session and loses the run).');
  }
  if (!isContinuation && !madeProgress) return allowDecision();
  if (isStalledStop(planState, isContinuation, madeProgress, newToolCalls)) {
    return noticeDecision(MODULE_ID, `the run of plan \`${planSlug}\` stalled at step ${nextStep.stepNumber} of ${planSteps.length}; the agent stopped without going on.`);
  }
  return blockDecision(MODULE_ID, buildRunReason(planSlug, nextStep.stepNumber, planSteps.length, nextStep.step.text));
}

export default {
  id: MODULE_ID,
  event: 'Stop',
  feature: 'sizing',
  description: 'Keeps the agent going through an approved `run: through` plan until it is done; it stops only at a `(consent)` step, an `ai1 plan-pause`, or the end. A `(preflight)` step of any approved deep plan needs an independent audit report first.',
  run({ hookInput, projectRoot, sharedRoot = projectRoot, environment }) {
    const sessionPlanSlugs = readSessionPlanSlugs(hookInput, sharedRoot, environment);
    if (!sessionPlanSlugs || sessionPlanSlugs.size === 0) return allowDecision();
    const approvals = readApprovals(sharedRoot, environment);
    const runningPlans = listWorkPlans(listPlanRoots(projectRoot, sharedRoot))
      .filter((workPlan) => sessionPlanSlugs.has(workPlan.slug) && workPlan.size === 'deep' && workPlan.status === 'approved' && isPlanApproved(workPlan, approvals))
      .map((workPlan) => {
        const planText = readFileSync(workPlan.planPath, 'utf8');
        return { ...workPlan, planText, isRunThrough: isRunThroughPlan(planText) };
      })
      .filter((workPlan) => workPlan.isRunThrough || findNextStep(readPlanSteps(workPlan.planText))?.step.isPreflight);
    if (runningPlans.length === 0) return allowDecision();

    const statePath = sessionStatePath(resolveStateDirectory(environment), hookInput.session_id, sharedRoot, 'plan-runner');
    const runnerState = { plans: {}, ...readStateJson(statePath) };
    const newToolCalls = countNewToolCalls(hookInput.transcript_path, runnerState);
    const contextTokens = readContextTokens(hookInput.transcript_path);
    let decision = allowDecision();
    for (const workPlan of runningPlans) {
      runnerState.plans[workPlan.slug] ||= {};
      const planDecision = decideForPlan({
        planSlug: workPlan.slug,
        planText: workPlan.planText,
        progressMilliseconds: progressModifiedMilliseconds(workPlan.planPath),
        planState: runnerState.plans[workPlan.slug],
        isContinuation: Boolean(hookInput.stop_hook_active),
        newToolCalls,
        pause: takePlanPause(hookInput.session_id, sharedRoot, workPlan.slug, environment),
        contextTokens,
        isRunThrough: workPlan.isRunThrough,
        findPreflightProblem: (stepNumber, stepText) => findPreflightReportProblem({
          planDirectory: dirname(workPlan.planPath), planSlug: workPlan.slug, stepNumber, stepText,
          dispatches: runnerState.preflightDispatches || [],
        }),
      });
      if (decision.kind === 'allow' || planDecision.kind === 'block') decision = planDecision;
    }
    writeStateText(statePath, JSON.stringify(runnerState));
    return decision;
  },
};
