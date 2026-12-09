// sizing-gate (PreToolUse, feature `sizing`): while a deep design of this session (not a plan task's
// plan, which needs no approval) is not approved
// by the person, refuses edits to project files outside `.ai1/`, the knowledge bundle and later entries (Edit,
// Write, MultiEdit, NotebookEdit, and shell commands that write files) and asks before inline
// interpreter scripts, whose writes cannot be told from the command line (refuses them when nobody is
// there to answer: an unattended permission mode relaxed that ask to allow, and a whole importer was
// written with inline scripts on 2026-12-07). Designing, asking and reading stay free; building waits
// for the approval that sizing-approval records.

import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { allowDecision, askDecision, denyDecision, withReasonCode, UNATTENDED_PERMISSION_MODES } from '../core/hook-io.mjs';
import { findMainCheckout, findWorkingTreeTop } from '../core/project-roots.mjs';
import { readSessionBase } from '../core/session-base.mjs';
import { listShellWriteTargets } from '../core/shell-writes.mjs';
import { baseName, splitSimpleCommands } from '../core/shell-parse.mjs';
import {
  listActivePlans, listPlanRoots, ensureWorkDirectoryIgnored, readApprovals, isPlanApproved, readSessionPlanSlugs, UNAPPROVED_STATUSES,
} from './sizing-work.mjs';
import { projectRelativePath } from '../core/project-paths.mjs';
import { findPlanScenarioViolation } from './sizing-scenarios.mjs';
import { isFeatureEnabled } from '../core/features.mjs';
import { LATER_DIRECTORY } from '../later/later-documents.mjs';
import { KNOWLEDGE_BUNDLE_PATH, WORK_DIRECTORY } from '../core/config.mjs';

const MODULE_ID = 'sizing-gate';
export const FILE_EDITING_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

// Project-relative paths the tool call would write; paths outside the project are left out.
export function listEditedProjectPaths(hookInput, projectRoot) {
  const toolInput = hookInput.tool_input || {};
  const workingDirectory = hookInput.cwd || projectRoot;
  const candidatePaths = hookInput.tool_name === 'Bash'
    ? listShellWriteTargets(toolInput.command).targetPaths
    : [toolInput.file_path ?? toolInput.notebook_path];
  return candidatePaths
    .map((candidatePath) => projectRelativePath(projectRoot, candidatePath, workingDirectory))
    .filter((relativePath) => relativePath !== null);
}

// A session in the main checkout editing a file of one of the repository's linked worktrees is gated
// as if it worked there (that worktree's plans count, its design folders stay free): the worktree
// root, or null.
function findEditedWorktreeRoot(hookInput, projectRoot, sharedRoot) {
  if (projectRoot !== sharedRoot) return null;
  for (const relativePath of listEditedProjectPaths(hookInput, projectRoot)) {
    const treeTop = findWorkingTreeTop(dirname(join(projectRoot, relativePath)));
    if (treeTop && treeTop !== projectRoot && findMainCheckout(treeTop) === sharedRoot) return treeTop;
  }
  return null;
}

function isPathInside(relativePath, directoryPath) {
  const directoryPrefix = String(directoryPath).replace(/^\.\//, '').replace(/\/+$/, '');
  return relativePath === directoryPrefix || relativePath.startsWith(`${directoryPrefix}/`);
}

export function findUnapprovedPlan(planRoots, sessionStartMilliseconds, approvals, sessionPlanSlugs = null) {
  return listActivePlans(planRoots, sessionStartMilliseconds, sessionPlanSlugs)
    .find((workPlan) => workPlan.size === 'deep' && (UNAPPROVED_STATUSES.has(workPlan.status) || !isPlanApproved(workPlan, approvals)));
}

// The text a Write, Edit or MultiEdit leaves in a file whose current text is `diskText`.
function applyFileEdit(toolName, toolInput, diskText) {
  if (toolName === 'Write') return String(toolInput.content ?? '');
  const fileEdits = toolName === 'MultiEdit' ? toolInput.edits || [] : [toolInput];
  return fileEdits.reduce((editedText, fileEdit) => {
    const oldString = String(fileEdit?.old_string ?? '');
    const newString = String(fileEdit?.new_string ?? '');
    if (!oldString) return editedText;
    return fileEdit.replace_all ? editedText.split(oldString).join(newString) : editedText.replace(oldString, () => newString);
  }, diskText);
}

function isPlanPath(relativePath) {
  return Boolean(relativePath) && basename(relativePath) === 'plan.md' && dirname(dirname(relativePath)) === WORK_DIRECTORY;
}

// A write to a plan with behaviour scenarios that sets `status: done` by hand or drops an approved
// scenario: the reason to refuse it, or null. Milliseconds: reads only that plan.md.
function findPlanWriteViolation(hookInput, planRoots) {
  if (!['Write', 'Edit', 'MultiEdit'].includes(hookInput.tool_name)) return null;
  const planRoot = planRoots.find((candidateRoot) => isPlanPath(listEditedProjectPaths(hookInput, candidateRoot)[0]));
  if (!planRoot) return null;
  const relativePath = listEditedProjectPaths(hookInput, planRoot)[0];
  const planPath = join(planRoot, relativePath);
  if (!existsSync(planPath)) return null;
  const diskText = readFileSync(planPath, 'utf8');
  return findPlanScenarioViolation(basename(dirname(relativePath)), diskText, applyFileEdit(hookInput.tool_name, hookInput.tool_input || {}, diskText));
}

const PLAN_FILE_IN_COMMAND = new RegExp(`(?:^|[\\s'"=/])${WORK_DIRECTORY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^/\\s'"]+/plan\\.md|(?:^|\\s)plan\\.md(?=$|\\s)`);
const ABANDONED_STATUS = /^status:\s*abandoned\s*$/m;

// A way round the gate seen in real sessions (the 2026-12-07 retro): a plan moved away, removed or
// re-dated, its status rewritten from the shell, set abandoned, or a worktree branch merged by hand. Not
// refused (each can be legitimate): only named, so the decision log counts it as `reason`.
export function findGateBypass(hookInput, planRoots) {
  if (hookInput.tool_name === 'Bash') {
    for (const { words } of splitSimpleCommands(String(hookInput.tool_input?.command || ''))) {
      const commandName = baseName(words[0]);
      const gitSubcommand = commandName === 'git' ? words.find((word, wordIndex) => wordIndex > 0 && !word.startsWith('-')) : null;
      const namesPlan = words.slice(1).some((word) => PLAN_FILE_IN_COMMAND.test(word));
      if (namesPlan && (['mv', 'rm'].includes(commandName) || ['mv', 'rm'].includes(gitSubcommand))) return 'bypass-plan-moved';
      if (namesPlan && commandName === 'touch') return 'bypass-plan-touched';
      if (namesPlan && commandName === 'sed' && words.some((word) => /status/.test(word))) return 'bypass-plan-status-shell';
      if (gitSubcommand === 'merge' && words.some((word) => /^wt\//.test(word))) return 'bypass-manual-merge';
    }
    return null;
  }
  if (!['Write', 'Edit', 'MultiEdit'].includes(hookInput.tool_name)) return null;
  const planRoot = planRoots.find((candidateRoot) => isPlanPath(listEditedProjectPaths(hookInput, candidateRoot)[0]));
  if (!planRoot) return null;
  const planPath = join(planRoot, listEditedProjectPaths(hookInput, planRoot)[0]);
  const diskText = existsSync(planPath) ? readFileSync(planPath, 'utf8') : '';
  const editedText = applyFileEdit(hookInput.tool_name, hookInput.tool_input || {}, diskText);
  return !ABANDONED_STATUS.test(diskText) && ABANDONED_STATUS.test(editedText) ? 'bypass-plan-abandoned' : null;
}

export default {
  id: MODULE_ID,
  event: 'PreToolUse',
  toolNames: [...FILE_EDITING_TOOLS, 'Bash'],
  feature: 'sizing',
  description: 'Refuses code edits while a deep design of this session waits for the person\'s approval.',
  run({ hookInput, config, projectRoot: hookProjectRoot, sharedRoot = hookProjectRoot, environment }) {
    const projectRoot = findEditedWorktreeRoot(hookInput, hookProjectRoot, sharedRoot) || hookProjectRoot;
    // A session isolated in a worktree writes its plans there (it cannot write the main checkout); the
    // gate, the approval and `ai1 step-done` read both, and finish or drop moves them home. The
    // worktree's `.ai1/work/` must ignore itself before the first plan, or it would be committed.
    const planRoots = listPlanRoots(projectRoot, sharedRoot);
    if (projectRoot !== sharedRoot && listEditedProjectPaths(hookInput, projectRoot).some((relativePath) => isPathInside(relativePath, WORK_DIRECTORY))) {
      ensureWorkDirectoryIgnored(projectRoot);
    }
    const bypassCode = findGateBypass(hookInput, planRoots);
    const allowAndNameBypass = () => (bypassCode ? withReasonCode(allowDecision(), bypassCode) : allowDecision());
    const planWriteViolation = findPlanWriteViolation(hookInput, planRoots);
    if (planWriteViolation) return withReasonCode(denyDecision(MODULE_ID, `Deep task: ${planWriteViolation}`), 'plan-write');
    // Designing stays free: the work folder, the knowledge bundle and, with the later feature, later entries.
    const designDirectories = [WORK_DIRECTORY, KNOWLEDGE_BUNDLE_PATH, isFeatureEnabled('later', config) && LATER_DIRECTORY].filter(Boolean);
    const editedPaths = listEditedProjectPaths(hookInput, projectRoot)
      .filter((relativePath) => !designDirectories.some((designDirectory) => isPathInside(relativePath, designDirectory)));
    // An inline script (`python3 - <<EOF`, `node -e`) may write any file, and may only read.
    const runsInlineScript = hookInput.tool_name === 'Bash' && listShellWriteTargets(hookInput.tool_input?.command).runsInlineScript;
    if (editedPaths.length === 0 && !runsInlineScript) return allowAndNameBypass();
    const sessionBase = readSessionBase(hookInput, sharedRoot, environment);
    const unapprovedPlan = findUnapprovedPlan(planRoots, sessionBase?.sessionStartMilliseconds, readApprovals(sharedRoot, environment),
      readSessionPlanSlugs(hookInput, sharedRoot, environment));
    if (!unapprovedPlan) return allowAndNameBypass();
    if (editedPaths.length === 0 && UNATTENDED_PERMISSION_MODES.has(hookInput.permission_mode)) {
      return withReasonCode(denyDecision(MODULE_ID, `Deep task: the design \`${unapprovedPlan.relativePath}\` is not approved yet and an inline script may write project files, which cannot be checked; with nobody to ask in this permission mode it is refused. Read with plain commands (cat, grep, rg) meanwhile; scripts and edits wait for the person's approval of the design.`), 'inline-script-unattended');
    }
    if (editedPaths.length === 0) {
      return withReasonCode(askDecision(MODULE_ID, `Deep task: the design \`${unapprovedPlan.relativePath}\` is not approved yet and this inline script may write project files. Confirm only if it just reads; edits wait for the approval.`), 'inline-script');
    }
    return withReasonCode(denyDecision(MODULE_ID, [
      `Deep task: the design \`${unapprovedPlan.relativePath}\` (status: ${unapprovedPlan.status}) is not approved by the person yet, so \`${editedPaths[0]}\` cannot be edited.`,
      unapprovedPlan.status === 'ready'
        ? 'Ask the person to approve it (or what to change); their reply unlocks edits.'
        : 'Finish the design, set `status: ready` and ask the person to approve it; their reply unlocks edits.',
      'If the person wants to skip the design, set the plan to `status: abandoned` and say so.',
    ].join(' ')), unapprovedPlan.status === 'ready' ? 'unapproved-ready' : 'unapproved-draft');
  },
};
