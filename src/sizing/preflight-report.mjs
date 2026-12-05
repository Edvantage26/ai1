// The report of an independent pre-flight audit (/ai1:verify-preflight-audit) of a plan step marked
// `(preflight)`: `preflight-<step number>.md` next to the plan. plan-runner lets the agent stop for the
// person's consent at that step only when the report is valid:
// - a `Verdict:` line (ready, ready with fixes, not ready);
// - a subagent dispatched in this session whose prompt names the report (`<slug>/preflight-<n>.md`) and
//   quotes the step's current first line, so the session that wrote the plan cannot write the verdict
//   itself, and a step edited after the audit (an accepted fix) needs a new one. Checked on the prompt,
//   not on a line of the report, because the main session writes the report.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eventContentBlocks } from '../core/transcript-scan.mjs';

const VERDICT_LINE_PATTERN = /^\s*Verdict:\s*\S/im;
const SUBAGENT_TOOL_NAMES = new Set(['Agent', 'Task']);
const MAX_KEPT_PROMPT_CHARACTERS = 8000;

export function preflightReportName(stepNumber) {
  return `preflight-${stepNumber}.md`;
}

// `<slug>/preflight-<n>.md`, the name a dispatch prompt must carry.
export function preflightReportKey(planSlug, stepNumber) {
  return `${planSlug}/${preflightReportName(stepNumber)}`;
}

function normalizeStepText(stepText) {
  return String(stepText || '').replace(/\s+/g, ' ').trim();
}

// [{ reportKey, promptText }] of the subagent dispatches among these transcript events that name a
// report; the prompt with its whitespace collapsed, kept to check which step text it quoted.
export function listDispatchedPreflightReports(transcriptEvents) {
  const dispatches = [];
  for (const transcriptEvent of transcriptEvents) {
    for (const toolUse of eventContentBlocks(transcriptEvent, 'tool_use')) {
      if (!SUBAGENT_TOOL_NAMES.has(toolUse.name)) continue;
      const promptText = String(toolUse.input?.prompt || '');
      const keyedPromptText = promptText.replace(/\\/g, '/');
      const keptPromptText = normalizeStepText(promptText).slice(0, MAX_KEPT_PROMPT_CHARACTERS);
      for (const reportMatch of keyedPromptText.matchAll(/([\w.-]+\/preflight-\d+\.md)/g)) dispatches.push({ reportKey: reportMatch[1], promptText: keptPromptText });
    }
  }
  return dispatches;
}

// null when the report lets the stop through, else why it does not (missing, no verdict, no dispatch for
// this step as it reads now). `stepText` is the step's first line, as plan-steps reads it.
export function findPreflightReportProblem({ planDirectory, planSlug, stepNumber, stepText, dispatches }) {
  const reportPath = join(planDirectory, preflightReportName(stepNumber));
  if (!existsSync(reportPath)) return 'there is no audit report yet';
  const reportText = readFileSync(reportPath, 'utf8');
  if (!VERDICT_LINE_PATTERN.test(reportText)) return 'the report has no `Verdict:` line';
  const reportKey = preflightReportKey(planSlug, stepNumber);
  const reportDispatches = dispatches.filter((dispatch) => dispatch.reportKey === reportKey);
  if (reportDispatches.length === 0) return 'no auditor subagent was dispatched in this session with that report path in its prompt';
  const currentStepText = normalizeStepText(stepText);
  if (!reportDispatches.some((dispatch) => dispatch.promptText.includes(currentStepText))) return 'no auditor prompt quotes the step as it reads now (it changed after the audit, or the prompt did not quote its first line)';
  return null;
}
