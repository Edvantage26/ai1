// foreign-repo (PreToolUse, feature `delegate`): an edit to a file of another repository that has ai1
// active is refused, with the way to delegate it to a session started there (/ai1:session-delegate-change,
// `ai1 delegate`), where that repository's own config, hooks, CLAUDE.md and skills apply. The edited
// repository decides with its own `features.delegate` (the launch repository does not override it), so
// the dispatcher runs this module even where the launch directory has no ai1 (`decidedByTarget`).
// A repository without ai1 only gets one line of context per session; submodules of the launch
// repository are part of the project. Reading is never refused. Edits through the shell count as far as
// their command line tells (redirections, sed -i, cp/mv/rm targets); inline scripts are not read.
// A repository the person allowed here keeps its own guards (target-guards): for the files a call
// changes there and for the commands it runs there (cwd, `cd <dir>`, `git -C <dir>`).

import { homedir } from 'node:os';
import { join } from 'node:path';
import { allowDecision, contextDecision, denyDecision } from '../core/hook-io.mjs';
import { getModuleOptions, isModuleEnabled, loadHarnessConfig } from '../core/config.mjs';
import { isFeatureEnabled } from '../core/features.mjs';
import { describeOwningRepository } from '../core/owning-repo.mjs';
import { findMainCheckout } from '../core/project-roots.mjs';
import { listToolCallChanges } from '../core/tool-call-paths.mjs';
import { checkTargetGuards, listCommandDirectories, loadMainCheckoutConfig } from './target-guards.mjs';
import { isKnowledgeBundleFile } from './target-knowledge.mjs';
import { describeForeignRead, seenStatePath } from '../okf/okf-file-context.mjs';
import { readStateText } from '../core/session-state.mjs';
import { listEditHereRepositories } from '../sizing/plan-grants.mjs';
import { noteRepositoryOnce, readAllowedRepositories, readHotEditedFiles, recordHotEditedFiles, rememberPermissionMode } from './delegate-state.mjs';

const MODULE_ID = 'foreign-repo';
const MODULE_FEATURE = 'delegate';
// Files of another repository a session may change from here before it must delegate, when that
// repository says nothing: on by default (decided by the person on 2026-11-28, "algo por defecto").
const DEFAULT_HOT_MAX_FILES = 3;
// A shell call that runs `ai1 delegate` (also by its full path): the session's mode is remembered just
// before it runs, so a delegation decided without touching the other repository inherits it too (#12).
const DELEGATE_INVOCATION = /\bai1\s+delegate\b/;

// The repository's own decision: its config (or its main checkout's) enables this module.
function delegateEnabledIn(repoRoot) {
  for (const candidateRoot of [repoRoot, findMainCheckout(repoRoot)]) {
    const loadedConfig = loadHarnessConfig(candidateRoot);
    if (loadedConfig.status === 'ok') return isModuleEnabled({ id: MODULE_ID, feature: MODULE_FEATURE }, loadedConfig.config);
  }
  return false;
}

// From a repository's main checkout config: how many files a session may hot-edit there
// (`modules["foreign-repo"].hot_max_files`, DEFAULT_HOT_MAX_FILES when missing; 0: hot edits off, every
// edit is delegated) and
// whether it works in worktrees (then its main checkout is not edited).
function readHotEditSettings(repoRoot) {
  const targetConfig = loadMainCheckoutConfig(repoRoot);
  if (!targetConfig) return { hotMaxFiles: 0, usesWorktrees: false };
  const configuredMaxFiles = getModuleOptions(MODULE_ID, targetConfig).hot_max_files ?? DEFAULT_HOT_MAX_FILES;
  return { hotMaxFiles: Number.isInteger(configuredMaxFiles) && configuredMaxFiles > 0 ? configuredMaxFiles : 0, usesWorktrees: isFeatureEnabled('worktrees', targetConfig) };
}

// The main checkouts of the repositories the person allowed here this session (`ai1 delegate allow`)
// or their approved plan says to edit from here (`<repo>: edit here`).
function listAllowedMainCheckouts(hookInput, projectRoot, environment) {
  const allowedMainCheckouts = new Set(Object.keys(readAllowedRepositories(hookInput.session_id, environment)).map((allowedRoot) => findMainCheckout(allowedRoot)));
  for (const editableCheckout of listEditHereRepositories({ projectRoot, environment })) allowedMainCheckouts.add(editableCheckout);
  return allowedMainCheckouts;
}

// Subagent types that only read (Claude Code's built-in Explore and Plan have no edit tools): they may
// look into another repository, as /ai1:session-delegate-change itself recommends.
const READ_ONLY_SUBAGENT_TYPES = new Set(['explore', 'plan']);
// Paths a subagent prompt or a shell command names: POSIX absolute, `~/`, or a Windows drive.
const MENTIONED_PATH_PATTERN = /(?:^|[\s`'"(<[])((?:\/|~\/|[A-Za-z]:\\)[^\s`'")<>\]]+)/g;

function listMentionedPaths(freeText) {
  return [...String(freeText || '').matchAll(MENTIONED_PATH_PATTERN)].map((pathMatch) => {
    const rawPath = pathMatch[1].replace(/[.,;:]+$/, '');
    return rawPath.startsWith('~/') ? join(homedir(), rawPath.slice(2)) : rawPath;
  });
}

// A subagent shares this session: in another repository it gets only hot edits (that repository's
// guards and cap), none of its session-start rules, skills or plugins. Launching one that may edit,
// with a prompt naming another repository with ai1 and delegate on that the person did not allow here, is
// refused with the way to delegate; a read-only subagent type goes through.
function checkSubagentLaunch(hookInput, projectRoot, launchHasAi1, environment) {
  const subagentType = String(hookInput.tool_input?.subagent_type || 'general-purpose').toLowerCase();
  if (READ_ONLY_SUBAGENT_TYPES.has(subagentType)) return null;
  const workingDirectory = hookInput.cwd || projectRoot;
  const allowedMainCheckouts = listAllowedMainCheckouts(hookInput, projectRoot, environment);
  for (const promptPath of listMentionedPaths(hookInput.tool_input?.prompt)) {
    const owningRepository = describeOwningRepository(promptPath, projectRoot, workingDirectory);
    if (!owningRepository || owningRepository.relation === 'launch') continue;
    if (owningRepository.relation === 'submodule' && launchHasAi1) continue;
    if (!owningRepository.hasAi1 || !delegateEnabledIn(owningRepository.repoRoot)) continue;
    const mainCheckout = findMainCheckout(owningRepository.repoRoot);
    if (allowedMainCheckouts.has(mainCheckout)) continue;
    return denyDecision(MODULE_ID, [
      `This subagent's prompt names ${quotePath(mainCheckout)}, another repository with ai1 active and its own rules.`,
      'A subagent is not a delegation: it shares this session, so there it gets only that repository\'s guards and a cap of a few files, none of its session-start rules, skills or plugins.',
      `To change files there, load /ai1:session-delegate-change (\`ai1 delegate --cwd ${mainCheckout} --brief <file>\`). If the subagent only reads there, launch it with subagent_type Explore.`,
      `Only if the person explicitly says the work must be done from here: \`ai1 delegate allow ${mainCheckout} --because "<their words>"\`, then retry.`,
    ].join(' '), [MODULE_ID]);
  }
  return null;
}

// A shell command that reads or runs in another repository with its own knowledge bundle (`cat`, `grep`,
// `cd <repo> && ...`) gets the same pointer to that bundle as a Read of one of its files (okf-file-context),
// once per repository and agent: reading through the shell must not skip it.
function describeShellReads(hookInput, projectRoot, relatedEntries, environment) {
  const workingDirectory = hookInput.cwd || projectRoot;
  const statePath = seenStatePath(hookInput, projectRoot, environment);
  const seenKeys = new Set((readStateText(statePath) || '').split('\n').filter(Boolean));
  const readPaths = [...listCommandDirectories(hookInput, workingDirectory), ...listMentionedPaths(hookInput.tool_input?.command)];
  return readPaths.map((readPath) => describeForeignRead(hookInput, projectRoot, relatedEntries, statePath, seenKeys, readPath)).filter(Boolean);
}

function quotePath(pathText) {
  return `\`${pathText}\``;
}

// The repositories this call changes or runs in, outside the launch project:
// - delegatedRepositories: with ai1 and delegate on, not allowed here (refused);
// - allowedTargets: with ai1 and delegate on, allowed here by the person (their guards apply), keyed by
//   main checkout, each with { repoRoot, paths } (the working tree the call touches, paths it changes);
// - hotTargets: with ai1, delegate and hot edits on, not allowed: edited here up to their cap, with their
//   guards; keyed by main checkout, each with { repoRoot, maxFiles, paths } (paths this call changes);
// - plainRepositories: without ai1 (or delegate off there), told about once.
export function describeForeignEdits(hookInput, projectRoot, launchHasAi1, environment) {
  const workingDirectory = hookInput.cwd || projectRoot;
  const { changes } = listToolCallChanges(hookInput, workingDirectory);
  const allowedMainCheckouts = listAllowedMainCheckouts(hookInput, projectRoot, environment);
  const delegatedRepositories = new Map();
  const plainRepositories = new Map();
  const allowedTargets = new Map();
  const hotTargets = new Map();
  const classifyPath = (candidatePath, rawPath, { runsThere = false } = {}) => {
    const owningRepository = describeOwningRepository(candidatePath, projectRoot, workingDirectory);
    if (!owningRepository || owningRepository.relation === 'launch') return;
    // A submodule is part of the launch project, unless there is no launch project (no ai1 there).
    if (owningRepository.relation === 'submodule' && launchHasAi1) return;
    const mainCheckout = findMainCheckout(owningRepository.repoRoot);
    const isDelegated = owningRepository.hasAi1 && delegateEnabledIn(owningRepository.repoRoot);
    if (isDelegated && allowedMainCheckouts.has(mainCheckout)) {
      const allowedTarget = allowedTargets.get(mainCheckout) || { repoRoot: owningRepository.repoRoot, paths: [] };
      if (!runsThere) allowedTarget.paths.push(candidatePath);
      allowedTargets.set(mainCheckout, allowedTarget);
      return;
    }
    const { hotMaxFiles, usesWorktrees } = isDelegated ? readHotEditSettings(owningRepository.repoRoot) : { hotMaxFiles: 0 };
    if (hotMaxFiles) {
      const hotTarget = hotTargets.get(mainCheckout) || { repoRoot: owningRepository.repoRoot, maxFiles: hotMaxFiles, paths: [], mainCheckoutPath: null };
      if (!runsThere) hotTarget.paths.push(candidatePath);
      if (!runsThere && usesWorktrees && owningRepository.repoRoot === mainCheckout) hotTarget.mainCheckoutPath ||= rawPath;
      hotTargets.set(mainCheckout, hotTarget);
      return;
    }
    // Running a command in another repository is not an edit: only what it visibly writes is refused.
    if (runsThere) return;
    const targetMap = isDelegated ? delegatedRepositories : plainRepositories;
    if (!targetMap.has(owningRepository.repoRoot)) targetMap.set(owningRepository.repoRoot, rawPath);
  };
  for (const toolCallChange of changes) classifyPath(toolCallChange.path, toolCallChange.rawPath);
  for (const commandDirectory of listCommandDirectories(hookInput, workingDirectory)) classifyPath(commandDirectory, commandDirectory, { runsThere: true });
  return { delegatedRepositories, plainRepositories, allowedTargets, hotTargets };
}

// A delegation brief written into the other repository: `ai1 fork brief-path` run after `cd` into it gives a
// path there (seen 2026-12-07: the agent then wrote briefs to /tmp, blaming the guard).
const HANDOFF_PATH_PATTERN = /[\\/]\.ai1[\\/]work[\\/]handoffs[\\/]/;

function describeMainCheckoutEdit(mainCheckout, rawPath) {
  if (HANDOFF_PATH_PATTERN.test(rawPath)) {
    return `${quotePath(rawPath)} is a handoff in ${quotePath(mainCheckout)}, the other repository: a brief you delegate lives in this conversation's own repository. Run \`ai1 fork brief-path <slug>\` from this conversation's folder, without \`cd\` into the other repository, and pass that path to \`ai1 delegate --brief\`.`;
  }
  return [
    `${quotePath(rawPath)} is in the main checkout of ${quotePath(mainCheckout)}, a repository with ai1 that works in worktrees: hot edits go in a worktree of it.`,
    `Create one there (\`cd ${mainCheckout} && ai1 worktree create <name>\`), make the change inside it, commit in its branch and close it with \`ai1 worktree finish <name>\` from that repository (nothing is pushed).`,
  ].join(' ');
}

// The files that count toward `hot_max_files`: not those of the repository's knowledge bundle, which
// follow the change instead of growing it.
function listCountedFiles(editedPaths) {
  return [...new Set(editedPaths)].filter((editedPath) => !isKnowledgeBundleFile(editedPath));
}

function describeCapReached(mainCheckout, maxFiles, alreadyEdited) {
  return [
    `This session already changed ${alreadyEdited.length} file(s) of ${quotePath(mainCheckout)} (${alreadyEdited.map(quotePath).join(', ')}), which allows up to ${maxFiles} hot-edited files per session.`,
    'A change this size is delegated to a session started there: load /ai1:session-delegate-change and name these files in the brief.',
    'Do not reach it another way.',
  ].join(' ');
}

// Records the files this call changes in hot-edited and allowed repositories (their verify and
// knowledge checks at stop) and, the first time a repository is hot-edited in the session, adds what the
// agent needs to know about it to `baseDecision` (an allow, a context line or an ask).
function recordHotEdits(baseDecision, hotTargets, allowedTargets, hookInput, projectRoot, environment) {
  for (const [mainCheckout, allowedTarget] of allowedTargets) {
    if (allowedTarget.paths.length) recordHotEditedFiles(hookInput.session_id, mainCheckout, allowedTarget.paths, environment);
  }
  const firstTimeLines = [];
  for (const [mainCheckout, hotTarget] of hotTargets) {
    if (!hotTarget.paths.length) continue;
    recordHotEditedFiles(hookInput.session_id, mainCheckout, hotTarget.paths, environment);
    if (!noteRepositoryOnce(hookInput.session_id, projectRoot, mainCheckout, environment)) continue;
    firstTimeLines.push([
      `Hot edit: ${quotePath(mainCheckout)} is another repository with ai1 that allows up to ${hotTarget.maxFiles} files changed from here per session; its guards apply.`,
      `Read its CLAUDE.md and \`.ai1/okf/index.md\` before changing more; its bundle files do not count toward that limit, update the concepts your change affects. Its skills, plugins, MCP servers and session-start rules do not apply here: if the change needs them, delegate it (/ai1:session-delegate-change). Before finishing, run \`ai1 verify --cwd ${hotTarget.repoRoot}\`.`,
    ].join(' '));
  }
  if (!firstTimeLines.length) return baseDecision;
  if (baseDecision.kind === 'ask') return { ...baseDecision, reason: `${baseDecision.reason} ${firstTimeLines.join(' ')}` };
  const baseText = baseDecision.kind === 'context' ? `${baseDecision.text}\n` : '';
  return contextDecision(MODULE_ID, `${baseText}${firstTimeLines.join('\n')}`);
}

export default {
  id: MODULE_ID,
  event: 'PreToolUse',
  toolNames: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'Agent', 'Task'],
  feature: MODULE_FEATURE,
  decidedByTarget: true,
  description: 'Refuses edits to files of another repository with ai1 active, and subagents that may edit sent there, and says how to delegate them to a session started there; one line of context for a repository without ai1.',
  run({ hookInput, projectRoot, config, environment, enabledModules = [] }) {
    if (hookInput.tool_name === 'Agent' || hookInput.tool_name === 'Task') return checkSubagentLaunch(hookInput, projectRoot, Boolean(config), environment) || allowDecision();
    const { delegatedRepositories, plainRepositories, allowedTargets, hotTargets } = describeForeignEdits(hookInput, projectRoot, Boolean(config), environment);
    // Any edit of another repository with ai1 may end in a delegation (now, past the hot-edit cap, or
    // from its main checkout), and so does running `ai1 delegate`: the delegated run inherits this session's mode.
    const invokesDelegate = hookInput.tool_name === 'Bash' && DELEGATE_INVOCATION.test(hookInput.tool_input?.command || '');
    if (delegatedRepositories.size || hotTargets.size || invokesDelegate) rememberPermissionMode(hookInput.session_id, hookInput.permission_mode, environment);
    if (delegatedRepositories.size) {
      const [repoRoot, rawPath] = [...delegatedRepositories][0];
      return denyDecision(MODULE_ID, [
        `${quotePath(rawPath)} belongs to another repository, ${quotePath(repoRoot)}, which has ai1 active and its own rules (config, hooks, CLAUDE.md, knowledge).`,
        'Do not edit it from this session, by any other route either: delegate the change to a session started there.',
        `Load /ai1:session-delegate-change: it writes the brief and runs \`ai1 delegate --cwd ${repoRoot} --brief <file>\`. Reading its files is fine.`,
        `Only if the person explicitly says this edit must be made here: \`ai1 delegate allow ${repoRoot} --because "<their words>"\`, then retry.`,
      ].join(' '), [MODULE_ID]);
    }
    const hotEditedFiles = readHotEditedFiles(hookInput.session_id, environment);
    for (const [mainCheckout, hotTarget] of hotTargets) {
      if (hotTarget.mainCheckoutPath) return denyDecision(MODULE_ID, describeMainCheckoutEdit(mainCheckout, hotTarget.mainCheckoutPath), [MODULE_ID]);
      const alreadyEdited = listCountedFiles(hotEditedFiles[mainCheckout] || []);
      if (listCountedFiles([...alreadyEdited, ...hotTarget.paths]).length > hotTarget.maxFiles) return denyDecision(MODULE_ID, describeCapReached(mainCheckout, hotTarget.maxFiles, alreadyEdited), [MODULE_ID]);
    }
    const launchRunsDanger = enabledModules.some((moduleDefinition) => moduleDefinition.id === 'danger');
    const workingDirectory = hookInput.cwd || projectRoot;
    for (const { repoRoot: targetRoot } of [...allowedTargets.values(), ...hotTargets.values()]) {
      const guardDecision = checkTargetGuards({ hookInput, targetRoot, launchRoot: projectRoot, launchRunsDanger, workingDirectory });
      if (guardDecision?.kind === 'deny') return guardDecision;
      if (guardDecision) return recordHotEdits(guardDecision, hotTargets, allowedTargets, hookInput, projectRoot, environment);
    }
    const contextLines = [...plainRepositories]
      .filter(([repoRoot]) => noteRepositoryOnce(hookInput.session_id, projectRoot, repoRoot, environment))
      .map(([repoRoot, rawPath]) => `${quotePath(rawPath)} belongs to another repository, ${quotePath(repoRoot)} (without ai1): read its CLAUDE.md, and its knowledge bundle if it has one, before changing it; its own rules apply.`);
    if (hookInput.tool_name === 'Bash') contextLines.push(...describeShellReads(hookInput, projectRoot, config?.related || [], environment));
    return recordHotEdits(contextLines.length ? contextDecision(MODULE_ID, contextLines.join('\n')) : allowDecision(), hotTargets, allowedTargets, hookInput, projectRoot, environment);
  },
};
