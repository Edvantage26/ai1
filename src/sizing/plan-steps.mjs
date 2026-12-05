// The steps of a work plan and its run mode. Steps are the `- [ ]` / `- [x]` lines of the `# Steps`
// section, which ends at the next level-1 heading (so `## Phase 2` headings inside it are allowed);
// code fences are skipped. A step marked `(consent)` is one the person decides when it comes; one marked
// `(preflight)` (costly or irreversible) is also a consent step, and needs an independent audit first.
// Frontmatter `run: through` asks the plan-runner hook to keep the agent going until the plan is done.

import { splitFrontmatter, readFrontmatterField } from '../core/frontmatter.mjs';

const STEPS_HEADING_PATTERN = /^#\s+steps\s*$/i;
const LEVEL_ONE_HEADING_PATTERN = /^#\s/;
const CODE_FENCE_PATTERN = /^\s*(```|~~~)/;
const STEP_LINE_PATTERN = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/;
const CONSENT_MARK_PATTERN = /\(consent\)/i;
const PREFLIGHT_MARK_PATTERN = /\(preflight\)/i;

// [{ text, isDone, isConsent, isPreflight }] in plan order.
export function readPlanSteps(planText) {
  const { bodyText } = splitFrontmatter(String(planText || ''));
  const planSteps = [];
  let isInsideSteps = false;
  let isInsideFence = false;
  for (const planLine of bodyText.split(/\r?\n/)) {
    if (CODE_FENCE_PATTERN.test(planLine)) { isInsideFence = !isInsideFence; continue; }
    if (isInsideFence) continue;
    if (LEVEL_ONE_HEADING_PATTERN.test(planLine)) { isInsideSteps = STEPS_HEADING_PATTERN.test(planLine); continue; }
    const stepMatch = isInsideSteps && STEP_LINE_PATTERN.exec(planLine);
    if (!stepMatch) continue;
    const isPreflight = PREFLIGHT_MARK_PATTERN.test(stepMatch[2]);
    planSteps.push({ text: stepMatch[2].trim(), isDone: stepMatch[1] !== ' ', isConsent: isPreflight || CONSENT_MARK_PATTERN.test(stepMatch[2]), isPreflight });
  }
  return planSteps;
}

// { stepNumber (1-based), step } of the first step not ticked, or null when every step is.
export function findNextStep(planSteps) {
  const stepIndex = planSteps.findIndex((planStep) => !planStep.isDone);
  return stepIndex < 0 ? null : { stepNumber: stepIndex + 1, step: planSteps[stepIndex] };
}

export function isRunThroughPlan(planText) {
  const { frontmatterText } = splitFrontmatter(String(planText || ''));
  return readFrontmatterField(frontmatterText, 'run').trim().toLowerCase() === 'through';
}
