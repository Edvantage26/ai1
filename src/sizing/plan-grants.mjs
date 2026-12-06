// Grants: the delicate actions the person approved up front in a plan (its `# Grants` section), carried to
// each part of the work so it runs without asking again. A grant is the person's: it counts only while
// the plan is approved with the same grants it had at the yes (their hash is stored by sizing-approval),
// and until the plan is done or abandoned. A grant lifts an ask, never a deny, and never a `danger` rule.
//
//   - <repo>: push <branch>            git push [-u] <remote> <branch> | <remote> HEAD:<branch>, never forced
//   - <repo>: run "<command prefix>"   a command starting with these words (two at least)
//   - <repo>: edit here                the conversation in charge edits that repo directly (foreign-repo)
//
// `<repo>` is an absolute path or a folder name next to the plan repo's main checkout; it is compared
// with the main checkout of the repo a command runs in (its worktrees count). Frontmatter
// `permission_mode: auto | default | bypassPermissions` is the mode of the plan's delegated runs.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { splitFrontmatter } from '../core/frontmatter.mjs';
import { findMainCheckout, findWorkingTreeTop } from '../core/project-roots.mjs';
import { readStateJson, resolveStateDirectory, shortHash, writeStateText } from '../core/session-state.mjs';
import { splitSimpleCommands } from '../core/shell-parse.mjs';
import { canonicalPlanPath, readScalar } from './joint-plans.mjs';
import { readPlanSteps } from './plan-steps.mjs';
import { listPlanRoots, listWorkPlans, readPlanStatus } from './sizing-work.mjs';
import { delegationRecordPath } from '../delegate/delegate-state.mjs';

export const PLAN_PERMISSION_MODES = new Set(['auto', 'default', 'bypassPermissions']);
const CLOSED_STATUSES = new Set(['done', 'abandoned']);
// A `run` prefix that starts like this would wave through far more than one action.
const REFUSED_RUN_STARTS = ['rm', 'sudo', 'dd', 'git push', 'git commit', 'git reset', 'git clean', 'git checkout', 'git branch', 'chmod', 'chown', 'curl', 'wget', 'bash', 'sh', 'node', 'python', 'python3'];
const FORCED_PUSH_FLAGS = /^(-f|--force.*|--mirror|--delete|-d|--prune|--all|--tags)$/;

function readGrantsSection(planText) {
  const { bodyText } = splitFrontmatter(planText);
  const sectionMatch = /^# Grants[ \t]*\r?\n([\s\S]*?)(?=^# |(?![\s\S]))/m.exec(bodyText || '');
  return sectionMatch ? sectionMatch[1] : '';
}

function readPermissionMode(planText) {
  const { frontmatterText } = splitFrontmatter(planText);
  return readScalar(frontmatterText, 'permission_mode') || null;
}

function parseGrantLine(grantText) {
  const lineMatch = /^([^:]+):\s*(.+)$/.exec(grantText);
  if (!lineMatch) return { problem: `"${grantText}": write it as "<repo>: push <branch>", "<repo>: run \\"<command>\\"" or "<repo>: edit here"` };
  const repoText = lineMatch[1].trim();
  const actionText = lineMatch[2].trim();
  if (/^edit here$/i.test(actionText)) return { grant: { repo: repoText, kind: 'edit-here', text: grantText } };
  const pushMatch = /^push\s+(\S+)$/i.exec(actionText);
  if (pushMatch) {
    if (/^[+-]/.test(pushMatch[1])) return { problem: `"${grantText}": a branch name, not a flag or a forced refspec` };
    return { grant: { repo: repoText, kind: 'push', branch: pushMatch[1], text: grantText } };
  }
  const runMatch = /^run\s+["'`](.+)["'`]$/i.exec(actionText);
  if (runMatch) {
    const prefixWords = runMatch[1].trim().split(/\s+/);
    if (prefixWords.length < 2) return { problem: `"${grantText}": a run prefix needs two words at least` };
    const prefixText = prefixWords.join(' ');
    const refusedStart = REFUSED_RUN_STARTS.find((startText) => prefixText === startText || prefixText.startsWith(`${startText} `));
    if (refusedStart) return { problem: `"${grantText}": a prefix starting with "${refusedStart}" would allow far more than one action${refusedStart === 'git push' ? '; use "push <branch>"' : ''}` };
    return { grant: { repo: repoText, kind: 'run', prefixWords, text: grantText } };
  }
  return { problem: `"${grantText}": unknown action (push <branch>, run "<command>", edit here)` };
}

// { grants, problems, permissionMode } of a plan's text; a line that does not parse is a problem, not a grant.
export function parseGrants(planText) {
  const grants = [];
  const problems = [];
  for (const sectionLine of readGrantsSection(planText).split(/\r?\n/)) {
    const itemMatch = /^\s*-\s+(.+?)\s*$/.exec(sectionLine);
    if (!itemMatch) continue;
    const { grant, problem } = parseGrantLine(itemMatch[1].replace(/^`|`$/g, ''));
    if (grant) grants.push(grant);
    else problems.push(problem);
  }
  const permissionMode = readPermissionMode(planText);
  if (permissionMode && !PLAN_PERMISSION_MODES.has(permissionMode)) problems.push(`permission_mode "${permissionMode}": use ${[...PLAN_PERMISSION_MODES].join(', ')}`);
  return { grants, problems, permissionMode: PLAN_PERMISSION_MODES.has(permissionMode) ? permissionMode : null };
}

// Steps that publish without a grant to carry it: a push with no `push <branch>` grant, a deploy with no
// `run "<command>"` grant. A step's words are not an approval (delegated runs are told so), so the work
// would stop there or push without the record the grants keep. [{ stepNumber, text, missing }].
const PUSH_STEP_PATTERN = /\b(push|pushea\w*|publica\w*|sub(e|ir|ida) a (main|origin)\w*)\b/i;
const DEPLOY_STEP_PATTERN = /\b(deploy\w*|despliega\w*|desplieg\w*|desplega\w*)\b/i;
export function listUngrantedPublishSteps(planText) {
  const { grants } = parseGrants(planText);
  const hasPushGrant = grants.some((grant) => grant.kind === 'push');
  const hasRunGrant = grants.some((grant) => grant.kind === 'run');
  return readPlanSteps(planText).flatMap((planStep, stepIndex) => {
    if (planStep.isDone) return [];
    const missing = [...(PUSH_STEP_PATTERN.test(planStep.text) && !hasPushGrant ? ['push <branch>'] : []), ...(DEPLOY_STEP_PATTERN.test(planStep.text) && !hasRunGrant ? ['run "<deploy command>"'] : [])];
    return missing.length ? [{ stepNumber: stepIndex + 1, text: planStep.text, missing }] : [];
  });
}

// The hash the approval pins: the Grants section and the mode, whitespace normalized ('' when neither).
export function hashGrants(planText) {
  const grantsText = readGrantsSection(planText).replace(/\s+/g, ' ').trim();
  const permissionMode = readPermissionMode(planText) || '';
  return grantsText || permissionMode ? shortHash(`${grantsText}|${permissionMode}`) : '';
}

function grantApprovalsPath(environment) {
  return join(resolveStateDirectory(environment), 'grant-approvals.json');
}

// Called at the person's yes (sizing-approval): the grants the plan has now are the approved ones.
export function recordGrantApproval(planPath, environment = process.env, approvedAt = new Date().toISOString()) {
  const grantsHash = hashGrants(readFileSync(planPath, 'utf8'));
  if (!grantsHash) return;
  const grantApprovals = readStateJson(grantApprovalsPath(environment));
  grantApprovals[canonicalPlanPath(resolve(planPath))] = { hash: grantsHash, approved_at: approvedAt };
  writeStateText(grantApprovalsPath(environment), JSON.stringify(grantApprovals, null, 2));
}

// The plan file as it is now: where it was given, or its canonical place (a finished worktree moves it).
function readCurrentPlanText(planPath) {
  for (const candidatePath of [planPath, canonicalPlanPath(planPath)]) {
    if (existsSync(candidatePath)) return readFileSync(candidatePath, 'utf8');
  }
  return null;
}

// { active, reason, grants, permissionMode } of a plan: active only while approved with these grants and open.
export function readActiveGrants(planPath, environment = process.env) {
  const absolutePlanPath = resolve(planPath);
  const inactive = (reason) => ({ active: false, reason, grants: [], permissionMode: null });
  const planText = readCurrentPlanText(absolutePlanPath);
  if (planText === null) return inactive(`no plan at ${absolutePlanPath}`);
  const planStatus = readPlanStatus(planText);
  if (CLOSED_STATUSES.has(planStatus)) return inactive(`the plan is ${planStatus}: its grants expired`);
  const approval = readStateJson(grantApprovalsPath(environment))[canonicalPlanPath(absolutePlanPath)];
  if (!approval) return inactive('the person has not approved this plan with its grants');
  if (approval.hash !== hashGrants(planText)) return inactive('its Grants or permission_mode changed after the person approved it; present the plan again and ask for a new yes');
  const { grants, permissionMode } = parseGrants(planText);
  return { active: true, reason: null, grants, permissionMode };
}

// The main checkout a grant names: an absolute path, or a folder next to the plan repo's main checkout.
export function resolveGrantRepository(repoText, planPath) {
  if (isAbsolute(repoText)) return findMainCheckout(repoText) || repoText;
  const planDirectory = dirname(resolve(planPath));
  const planRepository = findWorkingTreeTop(planDirectory);
  const planMainCheckout = planRepository ? (findMainCheckout(planRepository) || planRepository) : planDirectory;
  return join(dirname(planMainCheckout), repoText);
}

export function grantsForRepository(grants, repoRoot, planPath) {
  const targetMainCheckout = findMainCheckout(repoRoot) || repoRoot;
  return grants.filter((grant) => resolveGrantRepository(grant.repo, planPath) === targetMainCheckout);
}

// The allow rules a delegated run gets on its command line (`--allowedTools`), so Claude Code's
// classifier does not stop what the person approved. Narrow rules only: auto mode drops broad ones.
export function toAllowedToolRules(repositoryGrants) {
  const allowRules = [];
  for (const grant of repositoryGrants) {
    if (grant.kind === 'push') allowRules.push(`Bash(git push origin ${grant.branch})`, `Bash(git push -u origin ${grant.branch})`, `Bash(git push origin HEAD:${grant.branch})`);
    if (grant.kind === 'run') allowRules.push(`Bash(${grant.prefixWords.join(' ')})`, `Bash(${grant.prefixWords.join(' ')} *)`);
  }
  return allowRules;
}

function pushDestination(commandWords) {
  if (commandWords[0] !== 'git') return null;
  let wordIndex = 1;
  while (commandWords[wordIndex] === '-C' || commandWords[wordIndex] === '-c') wordIndex += 2;
  if (commandWords[wordIndex] !== 'push') return null;
  const pushArguments = commandWords.slice(wordIndex + 1).filter((pushWord) => pushWord !== '-u' && pushWord !== '--set-upstream');
  if (pushArguments.some((pushWord) => FORCED_PUSH_FLAGS.test(pushWord))) return null;
  if (pushArguments.length !== 2 || pushArguments[0].startsWith('-') || pushArguments[1].startsWith('+')) return null;
  return pushArguments[1].replace(/^HEAD:/, '');
}

// Whether one simple command (its words) is what a grant allows.
export function isCommandGranted(commandWords, grant) {
  if (grant.kind === 'push') return pushDestination(commandWords) === grant.branch;
  if (grant.kind === 'run') return grant.prefixWords.every((prefixWord, wordIndex) => commandWords[wordIndex] === prefixWord);
  return false;
}

// The grants a shell command line used (each simple command checked), for the delegation report.
export function listGrantsUsedBy(commandLine, repositoryGrants) {
  const usedGrants = new Set();
  for (const simpleCommand of splitSimpleCommands(String(commandLine || ''))) {
    for (const grant of repositoryGrants) if (isCommandGranted(simpleCommand.words, grant)) usedGrants.add(grant.text);
  }
  return [...usedGrants];
}

// The grants that apply to commands run in `projectRoot` from this session: in a delegated session, those
// of the plan it was started with; otherwise those of this repo's approved plans (the conversation in charge).
// The approved, open plans this session works under, each { planPath, grants }: in a delegated session the
// plan it was started with; otherwise this repo's own plans (the conversation in charge).
function readSessionPlans({ projectRoot, sharedRoot = projectRoot, environment = process.env }) {
  const planPaths = [];
  if (environment.AI1_DELEGATION) {
    const delegationRecord = readStateJson(delegationRecordPath(environment.AI1_DELEGATION, environment), null);
    if (delegationRecord?.plan_path) planPaths.push(delegationRecord.plan_path);
  } else {
    for (const workPlan of listWorkPlans(listPlanRoots(projectRoot, sharedRoot))) {
      if (!CLOSED_STATUSES.has(workPlan.status)) planPaths.push(workPlan.planPath);
    }
  }
  return planPaths
    .map((planPath) => ({ planPath, activeGrants: readActiveGrants(planPath, environment) }))
    .filter(({ activeGrants }) => activeGrants.active)
    .map(({ planPath, activeGrants }) => ({ planPath, grants: activeGrants.grants }));
}

// The grants that apply to commands run in `projectRoot` from this session.
export function readSessionGrants({ projectRoot, sharedRoot = projectRoot, environment = process.env }) {
  return readSessionPlans({ projectRoot, sharedRoot, environment }).flatMap(({ planPath, grants }) => grantsForRepository(grants, projectRoot, planPath));
}

// The main checkouts the session's plans let it edit directly (`<repo>: edit here`), as `delegate allow` does.
export function listEditHereRepositories({ projectRoot, sharedRoot = projectRoot, environment = process.env }) {
  const editableCheckouts = new Set();
  for (const { planPath, grants } of readSessionPlans({ projectRoot, sharedRoot, environment })) {
    for (const grant of grants) if (grant.kind === 'edit-here') editableCheckouts.add(resolveGrantRepository(grant.repo, planPath));
  }
  return editableCheckouts;
}

// Whether every simple command of a shell line that `isFlagged` picks is covered by one of the grants.
export function areFlaggedCommandsGranted(commandLine, sessionGrants, isFlagged) {
  const flaggedCommands = splitSimpleCommands(String(commandLine || '')).filter(isFlagged);
  return flaggedCommands.length > 0 && flaggedCommands.every((simpleCommand) => sessionGrants.some((grant) => isCommandGranted(simpleCommand.words, grant)));
}
