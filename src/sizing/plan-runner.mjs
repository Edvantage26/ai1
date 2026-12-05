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
// - in turns continued by this hook, 3 blocks in a row with no progress and no tool call are a stall: the
//   agent may stop and the person is told. A long step with tool calls never counts as a stall.
// Progress is a step ticked or `progress.md` written (`ai1 step-done`) since the previous Stop.
// At a `(consent)` stop with a large context, the person is told once per step that `/compact` is safe
// there: the session keeps its id, so the plan and its progress come back and the run goes on. Not
// `/clear`: a new session loses the run. A long context degrades the model before it fills the window.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { allowDecision, blockDecision, noticeDecision } from '../core/hook-io.mjs';
import { resolveStateDirectory, sessionStatePath, readStateJson, writeStateText } from '../core/session-state.mjs';
import { readNewTranscriptEvents, readContextTokens, eventContentBlocks, TOOL_USE_MARKER } from '../core/transcript-scan.mjs';
import { listPlanRoots, listWorkPlans, readApprovals, isPlanApproved, readSessionPlanSlugs } from './sizing-work.mjs';
import { readPlanSteps, findNextStep, isRunThroughPlan } from './plan-steps.mjs';

const MODULE_ID = 'plan-runner';
export const MAX_STALLED_BLOCKS = 3;
// Half of the usual 200k window, and already deep into a 1M one: where long-context studies see answers degrade.
export const COMPACT_OFFER_TOKENS = 100_000;

function pauseStatePath(sessionId, sharedRoot, environment) {
  return sessionStatePath(resolveStateDirectory(environment), sessionId, sharedRoot, 'plan-pause');
}

// `ai1 plan-pause`: the next stop of this session is let through for that plan.
export function recordPlanPause(sessionId, sharedRoot, planSlug, pauseReason, environment, pausedAt = new Date().toISOString()) {
  const statePath = pauseStatePath(sessionId, sharedRoot, environment);
  const pauses = readStateJson(statePath);
  pauses[planSlug] = { at: pausedAt, why: pauseReason };
  writeStateText(statePath, JSON.stringify(pauses));
}

// The pause recorded for the plan, removed as it is read (it lets one stop through), or null.
function takePlanPause(sessionId, sharedRoot, planSlug, environment) {
  const statePath = pauseStatePath(sessionId, sharedRoot, environment);
  const pauses = readStateJson(statePath);
  if (!pauses[planSlug]) return null;
  const planPause = pauses[planSlug];
  delete pauses[planSlug];
  writeStateText(statePath, JSON.stringify(pauses));
  return planPause;
}

function progressModifiedMilliseconds(planPath) {
  const progressPath = join(dirname(planPath), 'progress.md');
  return existsSync(progressPath) ? statSync(progressPath).mtimeMs : 0;
}

function countNewToolCalls(transcriptPath, runnerState) {
  const scanState = { offset: runnerState.offset || 0 };
  const newTranscript = readNewTranscriptEvents(transcriptPath, scanState, [TOOL_USE_MARKER]);
  if (!newTranscript) return 0;
  runnerState.offset = scanState.offset;
  return newTranscript.events.reduce((callCount, transcriptEvent) => callCount + eventContentBlocks(transcriptEvent, 'tool_use').length, 0);
}

export function buildRunReason(planSlug, stepNumber, stepCount, stepText) {
  return `Plan \`${planSlug}\` runs through (run: through): next is step ${stepNumber} of ${stepCount}: ${stepText}\n`
    + 'Go on without asking the person. Stop only at a `(consent)` step; if a check fails and you cannot fix it, '
    + `or the next action is not in the plan, run \`ai1 plan-pause ${planSlug} "<why>"\` and tell the person why.`;
}

// The decision for one plan, updating its entry of the runner state.
export function decideForPlan({ planSlug, planText, progressMilliseconds, planState, isContinuation, newToolCalls, pause, contextTokens = null }) {
  const planSteps = readPlanSteps(planText);
  const tickedCount = planSteps.filter((planStep) => planStep.isDone).length;
  const hasSnapshot = planState.tickedCount !== undefined;
  const madeProgress = !hasSnapshot || planState.tickedCount !== tickedCount || planState.progressMilliseconds !== progressMilliseconds;
  planState.tickedCount = tickedCount;
  planState.progressMilliseconds = progressMilliseconds;
  if (madeProgress || newToolCalls > 0) planState.stalls = 0;
  if (pause) { planState.stalls = 0; return allowDecision(); }
  const nextStep = findNextStep(planSteps);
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
  if (isContinuation && !madeProgress && newToolCalls === 0) {
    planState.stalls = (planState.stalls || 0) + 1;
    if (planState.stalls > MAX_STALLED_BLOCKS) {
      planState.stalls = 0;
      return noticeDecision(MODULE_ID, `the run of plan \`${planSlug}\` stalled at step ${nextStep.stepNumber} of ${planSteps.length}; the agent stopped without going on.`);
    }
  }
  return blockDecision(MODULE_ID, buildRunReason(planSlug, nextStep.stepNumber, planSteps.length, nextStep.step.text));
}

export default {
  id: MODULE_ID,
  event: 'Stop',
  feature: 'sizing',
  description: 'Keeps the agent going through an approved `run: through` plan until it is done; it stops only at a `(consent)` step, an `ai1 plan-pause`, or the end.',
  run({ hookInput, projectRoot, sharedRoot = projectRoot, environment }) {
    const sessionPlanSlugs = readSessionPlanSlugs(hookInput, sharedRoot, environment);
    if (!sessionPlanSlugs || sessionPlanSlugs.size === 0) return allowDecision();
    const approvals = readApprovals(sharedRoot, environment);
    const runningPlans = listWorkPlans(listPlanRoots(projectRoot, sharedRoot))
      .filter((workPlan) => sessionPlanSlugs.has(workPlan.slug) && workPlan.size === 'deep' && workPlan.status === 'approved' && isPlanApproved(workPlan, approvals))
      .map((workPlan) => ({ ...workPlan, planText: readFileSync(workPlan.planPath, 'utf8') }))
      .filter((workPlan) => isRunThroughPlan(workPlan.planText));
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
      });
      if (decision.kind === 'allow' || planDecision.kind === 'block') decision = planDecision;
    }
    writeStateText(statePath, JSON.stringify(runnerState));
    return decision;
  },
};
