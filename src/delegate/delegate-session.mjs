// `ai1 delegate`: a change to another repository made by a `claude -p` session started there, so that
// repository's own config, hooks, CLAUDE.md, MCP servers and skills apply. The delegated session cannot
// ask the person, so it stops: it ends with a structured result (`--json-schema`: status done or
// needs-input, question, report), anything that would prompt is denied at once (`--permission-prompts
// none`), and a guard of that repository that asked or refused shows in `permission_denials` (status
// blocked). The
// caller asks the person and resumes the same session (`--resume`), with a one-time allow for a
// confirmed command (danger and repo-rules honour it once in that session; a deny stays a deny).
// Every run is saved as JSON in ai1's state directory (`delegations/<session>.json`), so `--resume` and
// `show` find it from any folder. Claude Code is started with `claude`, or the command given with
// `--claude-command` / `AI1_CLAUDE_COMMAND` (a wrapper that logs in an account, for instance: what a
// machine needs belongs in a skill customization, not here). External programs go through
// `runCommand` so tests fake `claude`.

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { splitSimpleCommands } from '../core/shell-parse.mjs';
import { describeOwningRepository } from '../core/owning-repo.mjs';
import { runExternalCommand } from '../session/fork-session.mjs';
import { resolveClaudeCommand } from '../session/claude-command.mjs';
import { findTranscriptPath, readLastPersonText } from '../session/conversation-turns.mjs';
import { resolveStateDirectory } from '../core/session-state.mjs';
import { delegationRecordPath, delegationReportPath, grantOneTimeAllow, readRememberedPermissionMode } from './delegate-state.mjs';
import { findMainCheckout } from '../core/project-roots.mjs';
import { WORK_DIRECTORY } from '../core/config.mjs';
import { canonicalPlanPath, hashContractSection } from '../sizing/joint-plans.mjs';
import { grantsForRepository, readActiveGrants, toAllowedToolRules } from '../sizing/plan-grants.mjs';

export const DEFAULT_TIMEOUT_MINUTES = 60;
// The delegated session's result, validated by Claude Code (`structured_output` in its JSON): a status
// the caller acts on, never a line it must find in free text. Needs Claude Code 2.1.259 or later.
export const DELEGATE_RESULT_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'needs-input'], description: 'done when the work is finished and checked; needs-input when only the person can decide, or a tool or guard stopped you' },
    question: { type: 'string', description: 'with needs-input: the one question for the person' },
    report: { type: 'string', description: 'the complete report: what changed, what was left out and why, open points' },
  },
  required: ['status', 'report'],
};
const MINIMUM_CLAUDE_HINT = 'ai1 delegate needs Claude Code 2.1.259 or later (--permission-prompts, --json-schema): update it with `claude update`.';
const MAX_TAIL_CHARACTERS = 600;
// The delegated session's report is its whole structured report; a design report runs to several thousand
// characters (seen 2026-11-28: 2000 cut its first sentence). Longer than this, the start is marked cut.
const MAX_SUMMARY_CHARACTERS = 12000;

export function trimSummary(summaryText) {
  return summaryText.length > MAX_SUMMARY_CHARACTERS ? `[...] ${summaryText.slice(-MAX_SUMMARY_CHARACTERS)}` : summaryText;
}

export const DELEGATE_PROTOCOL = [
  '## How to finish (ai1 delegate)',
  'You were started by another Claude Code session to make this change in this repository; the person is not watching this session.',
  'Follow this repository\'s own rules (CLAUDE.md, worktrees, commits). Do not push (a plan step that says push or deploy is not an approval to do it).',
  'This repository has its own purpose (its CLAUDE.md and knowledge bundle say it): if the task brings in something specific to the project that sent it (its names, terms, paths, logic) that does not fit that purpose, build the general form that fits (data or config of that project instead of code here) or stop with status needs-input and say why.',
  'If this repository\'s rules say a change here also goes to another repository (a plugin, a client, a shared package), say in your report what goes there and whether it was done or is pending.',
  'Before reading much, check that you can do what the task needs (write in this repository, run the commands it names). If a tool is denied, stop at once and say which, with status needs-input, instead of trying other routes.',
  '`.ai1/work/` is local scratch, ignored by git: files there are not committed. If the task asks to commit one, leave it there and say so.',
  'If you need a decision only the person can take, do not guess: stop with status needs-input and the question.',
  'If a guard of this repository refuses or asks to confirm an action, do not reach the same result another way: stop and say what you wanted to run and why.',
  'Run the task through to the end without stopping between steps: stop only for a decision only the person can take, a check that fails, or something the task does not cover.',
  'When the change is done and checked, finish with status done.',
  'Your structured result is the only thing the caller receives: make its report complete (what changed, what was left out and why, open points), never a reference to an earlier message.',
].join('\n');

// The change protocol with what the person approved up front in the plan: the pushes and commands of
// this repository it grants, run without asking (the push only after the checks pass).
export function buildChangeProtocol(repositoryGrants = []) {
  const pushGrants = repositoryGrants.filter((grant) => grant.kind === 'push');
  const runGrants = repositoryGrants.filter((grant) => grant.kind === 'run');
  if (!pushGrants.length && !runGrants.length) return DELEGATE_PROTOCOL;
  const grantLines = [
    ...pushGrants.map((grant) => `- push \`${grant.branch}\`: once your checks pass, run exactly \`git push origin ${grant.branch}\` yourself and name the pushed commit in your report`),
    ...runGrants.map((grant) => `- run \`${grant.prefixWords.join(' ')}\` when the task reaches it`),
  ];
  return DELEGATE_PROTOCOL.replace('Do not push (a plan step that says push or deploy is not an approval to do it).', [
    'Do not push, except what the person approved up front in the plan for this repository:',
    ...grantLines,
    'Nothing else beyond the task: no forced push, no other branch. If a granted action is refused, stop with status needs-input naming it.',
  ].join('\n'));
}

// Allow rules on the delegated run's command line, placed before an option that takes one value, so
// the variadic `--allowedTools` never swallows the prompt.
function allowedToolArguments(allowRules) {
  return allowRules.length ? ['--allowedTools', ...allowRules] : [];
}

// The prompt after `--`: a brief that starts with a dash (a plan.md with its `---` frontmatter) would be
// read by `claude` as an unknown option and exit 1 (issue #13); `--` also ends `--allowedTools`.
function promptArguments(promptText) {
  return ['--', promptText];
}

// Unattended: a permission prompt nobody can answer is denied at once instead of hanging, and the run
// ends with a validated result.
function unattendedArguments() {
  return ['--permission-prompts', 'none', '--json-schema', JSON.stringify(DELEGATE_RESULT_SCHEMA)];
}

// The grants of `planPath` for the repository, or an error saying why there are none to carry.
function readPlanGrantsFor(planPath, repoRoot, environment) {
  const activeGrants = readActiveGrants(planPath, environment);
  if (!activeGrants.active) throw new Error(`--plan ${planPath}: ${activeGrants.reason}`);
  return { repositoryGrants: grantsForRepository(activeGrants.grants, repoRoot, planPath), planPermissionMode: activeGrants.permissionMode };
}

// Said before starting when no mode is known: in `claude -p` the default mode denies every tool the
// repository does not allow, so a run without one usually stops at its first write (issue #12).
export const NO_PERMISSION_MODE_REFUSAL = 'no permission mode: this session\'s mode was not found and none was given. Run it again with --permission-mode auto (recommended: the delegated session works unattended and Claude Code\'s classifier still checks each action), default (only the repository\'s allow list plus what the plan grants) or bypassPermissions (no checks but ai1\'s guards; only if the person chose it). A plan\'s `permission_mode` counts as given.';

// The protocol of a design session (`ai1 delegate --design --joint <plan>`): this repository's part of a
// joint plan, written as its sub-plan in its main checkout, linked back and pinned to the contract hash.
export function buildDesignProtocol({ jointPlanPath, repoRoot }) {
  const jointCanonicalPath = canonicalPlanPath(jointPlanPath);
  const planSlug = basename(dirname(jointCanonicalPath));
  const subplanPath = join(findMainCheckout(repoRoot), WORK_DIRECTORY, planSlug, 'plan.md');
  const contractHash = hashContractSection(readFileSync(jointPlanPath, 'utf8'));
  return [
    '## How to finish (ai1 delegate, design only)',
    'You were started by another Claude Code session to design this repository\'s part of a joint plan that spans several repositories; the person is not watching this session.',
    'Design only: read this repository\'s CLAUDE.md, its knowledge bundle (`.ai1/okf/index.md` and the concepts the change touches) and the code you need; change no code and do not commit.',
    `The joint plan is \`${jointCanonicalPath}\`: read its goal, its \`# Contract\`, its scenarios and the part asked of this repository.`,
    `Write this repository's part at \`${subplanPath}\` (the main checkout, not a worktree). If that folder already exists, stop with status needs-input naming it.`,
    `Its frontmatter, exactly: \`title: <this repository's part in one line>\`, \`size: plan\`, \`status: ready\`, \`parent: ${jointCanonicalPath}\`, \`contract: ${contractHash}\`.`,
    'Its body: `# Steps` (each with how it is checked), `# Behaviour` with the joint scenarios this repository owns copied with the same ids (S1, S2...) plus any of its own numbered after them, and `# Constraints` with the rules of this repository that shape the part, each with its source.',
    'Follow this repository\'s rules: anything they forbid in the contract is an objection to report, never something to work around.',
    'Finish with status done, or needs-input and the question for a decision only the person can take. The report: the sub-plan path; `Objections to the contract:` (each with the rule or concept behind it, or "none"); `Impacts on other repositories:` (or "none").',
    'Your structured result is the only thing the caller receives.',
  ].join('\n');
}

function git(repoRoot, gitArguments, runCommand) {
  const gitResult = runCommand('git', ['-C', repoRoot, ...gitArguments], { timeoutMilliseconds: 20_000 });
  return gitResult.status === 0 ? gitResult.stdout : '';
}

// Branch heads and worktree paths of a repository, to tell afterwards what the delegated session did.
export function snapshotRepository(repoRoot, runCommand = runExternalCommand) {
  const branchHeads = Object.fromEntries(git(repoRoot, ['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads'], runCommand)
    .split('\n').filter(Boolean).map((refLine) => refLine.split(' ')));
  const worktreePaths = git(repoRoot, ['worktree', 'list', '--porcelain'], runCommand)
    .split('\n').filter((worktreeLine) => worktreeLine.startsWith('worktree ')).map((worktreeLine) => worktreeLine.slice('worktree '.length));
  return { branchHeads, worktreePaths };
}

// Commits added on any branch since `startSnapshot`, and files changed by them or left uncommitted.
export function describeRepositoryChanges(repoRoot, startSnapshot, runCommand = runExternalCommand) {
  const currentSnapshot = snapshotRepository(repoRoot, runCommand);
  const startHeads = Object.values(startSnapshot.branchHeads);
  const commits = [];
  const changedFiles = new Set();
  for (const [branchName, headSha] of Object.entries(currentSnapshot.branchHeads)) {
    if (startSnapshot.branchHeads[branchName] === headSha) continue;
    const exclusions = startHeads.length ? ['--not', ...startHeads] : [];
    for (const logLine of git(repoRoot, ['log', '--format=%h %s', headSha, ...exclusions], runCommand).split('\n').filter(Boolean)) {
      const [shortSha, ...subjectWords] = logLine.split(' ');
      if (!commits.some((knownCommit) => knownCommit.sha === shortSha)) commits.push({ sha: shortSha, branch: branchName, subject: subjectWords.join(' ') });
    }
    const baseSha = startSnapshot.branchHeads[branchName] || startHeads.find(Boolean);
    if (baseSha) git(repoRoot, ['diff', '--name-only', baseSha, headSha], runCommand).split('\n').filter(Boolean).forEach((filePath) => changedFiles.add(filePath));
  }
  for (const worktreePath of currentSnapshot.worktreePaths) {
    for (const statusLine of git(worktreePath, ['status', '--porcelain'], runCommand).split('\n').filter(Boolean)) changedFiles.add(statusLine.slice(3));
  }
  return { commits, changedFiles: [...changedFiles].sort(), newWorktrees: currentSnapshot.worktreePaths.filter((worktreePath) => !startSnapshot.worktreePaths.includes(worktreePath)) };
}

// The validated result, or null when the run ended without one (a crash, the turn limit).
function readStructuredResult(runJson) {
  const structuredResult = runJson.structured_output;
  return structuredResult && DELEGATE_RESULT_SCHEMA.properties.status.enum.includes(structuredResult.status) ? structuredResult : null;
}

function describeDenial(permissionDenial) {
  const toolInput = permissionDenial?.tool_input || {};
  return { tool: permissionDenial?.tool_name || null, subject: toolInput.command || toolInput.file_path || toolInput.notebook_path || null };
}

// Turns one `claude -p --output-format json` run into the delegation status.
export function interpretRun(commandResult) {
  let runJson = null;
  try {
    runJson = JSON.parse(commandResult.stdout);
  } catch {
    // handled below as a failed run
  }
  if (!runJson || typeof runJson !== 'object') {
    const outputTail = String(commandResult.stderr || commandResult.stdout || '').trim();
    const updateHint = /unknown option '--(permission-prompts|json-schema)'/.test(outputTail) ? ` ${MINIMUM_CLAUDE_HINT}` : '';
    return { status: 'failed', question: null, summary: `claude exited ${commandResult.status} without a JSON result: ${outputTail.slice(-MAX_TAIL_CHARACTERS)}${updateHint}`, denied: [], exitCode: commandResult.status, sessionId: null, costUsd: null };
  }
  const denied = (runJson.permission_denials || []).map(describeDenial);
  const structuredResult = readStructuredResult(runJson);
  let status = structuredResult?.status || null;
  if (runJson.is_error) status = 'failed';
  else if (status !== 'done' && denied.length) status = 'blocked';
  else if (!status) status = 'failed';
  const question = status === 'blocked' && !structuredResult?.question
    ? `a guard of the repository refused or asked to confirm: ${denied.map((deniedCall) => `\`${deniedCall.subject}\``).join(', ')}`
    : structuredResult?.question?.trim() || null;
  const reportText = structuredResult ? String(structuredResult.report || '') : String(runJson.result || '');
  const summary = trimSummary(reportText.trim()) || (status === 'failed' ? `claude exited ${commandResult.status} (${runJson.subtype || 'no subtype'})` : '');
  return { status, question, summary, denied, exitCode: commandResult.status, sessionId: runJson.session_id || null, costUsd: runJson.total_cost_usd ?? null };
}

function delegationDirectory(environment) {
  return join(resolveStateDirectory(environment), 'delegations');
}

function recordPath(sessionId, environment) {
  return delegationRecordPath(sessionId, environment);
}

function saveRecord(delegationRecord, environment) {
  const savedPath = recordPath(delegationRecord.session_id, environment);
  mkdirSync(delegationDirectory(environment), { recursive: true });
  writeFileSync(savedPath, JSON.stringify(delegationRecord, null, 2) + '\n');
  return savedPath;
}

export function readDelegationRecord(sessionId, environment = process.env) {
  const savedPath = recordPath(sessionId, environment);
  return existsSync(savedPath) ? JSON.parse(readFileSync(savedPath, 'utf8')) : null;
}

function runClaude({ repoRoot, sessionId, claudeArguments, claudeCommand, environment, runCommand, timeoutMinutes, extraEnvironment = {} }) {
  const [launcherProgram, ...launcherArguments] = resolveClaudeCommand(claudeCommand, environment);
  // A report left by an earlier run must not pass for this one's.
  rmSync(delegationReportPath(sessionId, environment), { force: true });
  return runCommand(launcherProgram, [...launcherArguments, ...claudeArguments], {
    cwd: repoRoot,
    timeoutMilliseconds: Math.max(1, Number(timeoutMinutes) || DEFAULT_TIMEOUT_MINUTES) * 60_000,
    // Its hooks resolve the project from CLAUDE_PROJECT_DIR: the other repository, not this session's.
    // AI1_DELEGATION tells that repository's ai1 it runs a delegated session (delegate-report, and no
    // nudges meant for a person watching: personOnly modules).
    extraEnvironment: { CLAUDE_PROJECT_DIR: repoRoot, AI1_DELEGATION: sessionId, ...extraEnvironment },
  });
}

function permissionArguments(permissionMode) {
  return permissionMode ? ['--permission-mode', permissionMode] : [];
}

// What the delegated session's ai1 wrote when it stopped (delegate-report), or null.
function readSessionReport(sessionId, environment) {
  try {
    return JSON.parse(readFileSync(delegationReportPath(sessionId, environment), 'utf8'));
  } catch {
    return null;
  }
}

// Every delegation record on this machine (records being written are skipped).
export function readAllDelegationRecords(environment) {
  const directoryPath = delegationDirectory(environment);
  if (!existsSync(directoryPath)) return [];
  const delegationRecords = [];
  for (const fileName of readdirSync(directoryPath)) {
    if (!fileName.endsWith('.json') || fileName.endsWith('.report.json')) continue;
    try {
      delegationRecords.push(JSON.parse(readFileSync(join(directoryPath, fileName), 'utf8')));
    } catch {
      // A record being written: skip it this time.
    }
  }
  return delegationRecords;
}

// Other delegations to the same repository whose run overlapped this one (still running, or last
// updated after this one started): its branches may have moved under it with their commits, which this
// run's checks did not cover. `commits` lists theirs as far as their record knows them (`commits` of
// this run may hold some of them: git does not tell which session made a commit).
export function findConcurrentDelegations(baseRecord, environment) {
  const mainCheckout = findMainCheckout(baseRecord.repo);
  return readAllDelegationRecords(environment)
    .filter((otherRecord) => otherRecord.session_id !== baseRecord.session_id && findMainCheckout(otherRecord.repo) === mainCheckout)
    .filter((otherRecord) => otherRecord.status === 'running' || String(otherRecord.updated_at || otherRecord.started_at) >= String(baseRecord.started_at))
    .map((otherRecord) => ({
      session_id: otherRecord.session_id,
      status: otherRecord.status,
      brief: otherRecord.brief_path ? basename(otherRecord.brief_path) : otherRecord.design_for || otherRecord.plan_path || null,
      commits: (otherRecord.commits || []).map((otherCommit) => otherCommit.sha),
    }));
}

export function buildConcurrencyWarning(concurrentDelegations, repoRoot) {
  const otherCommits = concurrentDelegations.flatMap((concurrentDelegation) => concurrentDelegation.commits);
  return [
    `Other delegations worked in this repository during this run (${concurrentDelegations.map((concurrentDelegation) => `${concurrentDelegation.brief || concurrentDelegation.session_id} [${concurrentDelegation.status}]`).join(', ')}).`,
    otherCommits.length ? `Their commits (${otherCommits.join(', ')}) landed while it worked and its checks did not cover them; \`commits\` may list them too.` : 'Branches may move with their commits, which its checks did not cover.',
    `Before pushing, run the verify commands on the final branch: \`ai1 verify --cwd ${repoRoot}\`.`,
  ].join(' ');
}

function finishRun({ baseRecord, commandResult, runCommand, environment }) {
  const runOutcome = interpretRun(commandResult);
  const repositoryChanges = describeRepositoryChanges(baseRecord.repo, baseRecord.start_snapshot, runCommand);
  const concurrentDelegations = findConcurrentDelegations(baseRecord, environment);
  const sessionReport = readSessionReport(baseRecord.session_id, environment);
  const delegationRecord = {
    ...baseRecord,
    status: runOutcome.status,
    question: runOutcome.question,
    summary: runOutcome.summary,
    denied: runOutcome.denied,
    commits: repositoryChanges.commits,
    changed_files: repositoryChanges.changedFiles,
    new_worktrees: repositoryChanges.newWorktrees,
    verify: sessionReport?.verify ?? 'unknown',
    open_plans: sessionReport?.open_plans ?? [],
    exit_code: runOutcome.exitCode,
    cost_usd: runOutcome.costUsd,
    runs: (baseRecord.runs || 0) + 1,
    warning: baseRecord.permission_mode ? undefined : NO_PERMISSION_MODE_WARNING,
    grants_used: sessionReport?.grants_used ?? [],
    concurrent_delegations: concurrentDelegations.length ? concurrentDelegations : undefined,
    concurrency_warning: concurrentDelegations.length ? buildConcurrencyWarning(concurrentDelegations, baseRecord.repo) : undefined,
    updated_at: new Date().toISOString(),
  };
  delegationRecord.record_path = saveRecord(delegationRecord, environment);
  return delegationRecord;
}

// Effort levels `claude --effort` takes (Claude Code 2.1.319); a delegated run uses the person's default
// unless the caller lowers it for mechanical work.
export const DELEGATE_EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];

// --effort and --model for the run, checked; reused on resume unless given again.
function modelArguments({ effort, model }) {
  if (effort && !DELEGATE_EFFORT_LEVELS.includes(effort)) throw new Error(`--effort must be one of ${DELEGATE_EFFORT_LEVELS.join(', ')}`);
  return [...(effort ? ['--effort', effort] : []), ...(model ? ['--model', model] : [])];
}

const MAX_LISTED_CHANGED_FILES = 30;

// What the caller gets on stdout: the record without what only ai1 needs (the branch heads at start) and
// with at most 30 changed files (and their count), so each result does not fill the conversation in charge
// (seen 2026-12-07: 4 to 11 KB a run, 36 KB with 660 changed files). `ai1 delegate show` prints it whole.
export function compactRecordForCaller(delegationRecord) {
  const { start_snapshot: startSnapshot, ...callerRecord } = delegationRecord;
  const changedFiles = delegationRecord.changed_files || [];
  if (changedFiles.length <= MAX_LISTED_CHANGED_FILES) return callerRecord;
  return { ...callerRecord, changed_files: changedFiles.slice(0, MAX_LISTED_CHANGED_FILES), changed_files_count: changedFiles.length, changed_files_note: `first ${MAX_LISTED_CHANGED_FILES} of ${changedFiles.length}; ai1 delegate show ${delegationRecord.session_id} lists them all` };
}

// Starts a delegated session in `targetDirectory` with the brief (a file) or an inline task.
export function startDelegation({ targetDirectory, briefPath, taskText, jointPlanPath, planPath, permissionMode, maxTurns, timeoutMinutes, claudeCommand, callerSessionId, effort, model, environment = process.env, runCommand = runExternalCommand }) {
  const repoRoot = describeOwningRepository(resolve(targetDirectory), resolve(targetDirectory))?.repoRoot;
  if (!repoRoot) throw new Error(`${targetDirectory} is not inside a git repository`);
  let briefText = taskText ? String(taskText).trim() : '';
  if (briefPath) {
    if (!existsSync(briefPath)) throw new Error(`no brief file at ${briefPath}`);
    briefText = readFileSync(briefPath, 'utf8').trim();
  }
  if (!briefText) throw new Error('nothing to delegate: give --brief <file> or the task as text');
  if (jointPlanPath && !existsSync(jointPlanPath)) throw new Error(`no joint plan at ${jointPlanPath}`);
  // Grants go to build runs only: a design session changes no code and pushes nothing.
  const { repositoryGrants, planPermissionMode } = planPath && !jointPlanPath ? readPlanGrantsFor(planPath, repoRoot, environment) : { repositoryGrants: [], planPermissionMode: null };
  const finishProtocol = jointPlanPath ? buildDesignProtocol({ jointPlanPath, repoRoot }) : buildChangeProtocol(repositoryGrants);
  const effectivePermissionMode = permissionMode || planPermissionMode || readRememberedPermissionMode(callerSessionId, environment) || null;
  if (!effectivePermissionMode) throw new Error(NO_PERMISSION_MODE_REFUSAL);
  const runModelArguments = modelArguments({ effort, model });
  const sessionId = randomUUID();
  const startedAt = new Date().toISOString();
  const startSnapshot = snapshotRepository(repoRoot, runCommand);
  const baseRecord = {
    session_id: sessionId, repo: repoRoot, brief_path: briefPath || null, ...(jointPlanPath ? { design_for: canonicalPlanPath(jointPlanPath) } : {}),
    ...(planPath ? { plan_path: resolve(planPath), grants: repositoryGrants.map((grant) => grant.text) } : {}),
    permission_mode: effectivePermissionMode, claude_command: claudeCommand || null, timeout_minutes: Number(timeoutMinutes) || DEFAULT_TIMEOUT_MINUTES,
    start_snapshot: startSnapshot, started_at: startedAt, caller_session_id: callerSessionId || null,
    ...(effort ? { effort } : {}), ...(model ? { model } : {}),
  };
  // Saved before the run: `ai1 delegate list` shows it while it works, and its ai1 reads the plan from it.
  saveRecord({ ...baseRecord, status: 'running', runs: 0, updated_at: startedAt }, environment);
  const commandResult = runClaude({
    repoRoot,
    sessionId,
    claudeArguments: ['-p', ...allowedToolArguments(toAllowedToolRules(repositoryGrants)), ...unattendedArguments(), '--output-format', 'json', '--session-id', sessionId, ...permissionArguments(effectivePermissionMode), ...runModelArguments, ...(maxTurns ? ['--max-turns', String(maxTurns)] : []), ...promptArguments(`${briefText}\n\n${finishProtocol}`)],
    claudeCommand,
    environment,
    runCommand,
    timeoutMinutes,
  });
  return finishRun({ baseRecord, commandResult, runCommand, environment });
}

// Said in the result when the run had no permission mode: in `claude -p` the default mode denies every
// tool the repository does not allow, so a delegated session usually stops at its first write.
export const NO_PERMISSION_MODE_WARNING = 'no permission mode: the caller\'s mode was not found and none was given, so the delegated session ran in the default mode, where tools outside the repository\'s allow list are denied. Resume (or start) with --permission-mode <the mode of this session> if it was blocked.';

// Claude Code allow rules for a one-time allow: the person confirmed it, but in `claude -p` with
// `--permission-prompts none` Claude Code's own prompt for it (auto mode's classifier, a file outside the
// allow list) is a denial that ai1's one-time allow does not lift. Seen 2026-12-06: `rm venv` confirmed with
// --allow-once was denied twice. A file path gets Edit and Write rules; a command, its whole line and each
// simple command in it, as written.
export function allowOnceToolRules(allowOnceSubject) {
  const subjectText = String(allowOnceSubject || '').trim();
  if (!subjectText) return [];
  if (isAbsolute(subjectText) && !/\s/.test(subjectText)) return [`Edit(${subjectText})`, `Write(${subjectText})`];
  return [...new Set([subjectText, ...splitSimpleCommands(subjectText).map((simpleCommand) => simpleCommand.text)])].map((commandText) => `Bash(${commandText})`);
}

// Closes a delegation that stopped (blocked, needs-input, failed, done) and will not be resumed: its work
// was finished another way or dropped. Its record stays, with the earlier status and why, so
// `ai1 delegate list` no longer shows it as waiting. Seen 2026-12-06: a run left `blocked` after the
// conversation in charge finished its step itself kept showing as blocked.
export function closeDelegation(sessionId, reasonText, environment = process.env) {
  const delegationRecord = readDelegationRecord(sessionId, environment);
  if (!delegationRecord) throw new Error(`no delegation ${sessionId} recorded on this machine`);
  if (!reasonText || !String(reasonText).trim()) throw new Error('say why it is closed (--because "<why>")');
  if (delegationRecord.status === 'running') throw new Error(`delegation ${sessionId} is still running: wait for it to stop`);
  const closedRecord = { ...delegationRecord, status: 'closed', closed_from: delegationRecord.status, closed_because: String(reasonText).trim(), updated_at: new Date().toISOString() };
  closedRecord.record_path = saveRecord(closedRecord, environment);
  return closedRecord;
}

// Resumes a delegated session with the person's answer; `allowOnceSubject` is a command (or file) a
// guard asked about that the person confirmed, allowed once in that session.
// Whether the answer relayed is the person's last message in the calling session, word for word (spaces
// aside): only then does it reach the delegated session's ai1 as the person's own words (AI1_PERSON_ANSWER),
// where it can approve a design. Seen 2026-12-07: a relayed "Si adelante" was wrapped in the resume text
// (long, with "before") and did not approve the delegated session's design.
export function isPersonAnswerVerbatim(answerText, callerSessionId, environment = process.env) {
  const normalizeAnswer = (answerValue) => String(answerValue || '').replace(/\s+/g, ' ').trim();
  const lastPersonText = callerSessionId ? readLastPersonText(callerSessionId, environment) : null;
  return Boolean(lastPersonText) && normalizeAnswer(lastPersonText) === normalizeAnswer(answerText);
}

export function resumeDelegation({ sessionId, answerText, allowOnceSubject, permissionMode, timeoutMinutes, claudeCommand, effort, model, callerSessionId, environment = process.env, runCommand = runExternalCommand }) {
  const baseRecord = readDelegationRecord(sessionId, environment);
  if (!baseRecord) throw new Error(`no delegation ${sessionId} recorded on this machine`);
  if (baseRecord.status === 'closed') throw new Error(`delegation ${sessionId} was closed (${baseRecord.closed_because}): start a new one`);
  if (!answerText || !String(answerText).trim()) throw new Error('give the person\'s answer to resume with');
  if (allowOnceSubject) grantOneTimeAllow(sessionId, baseRecord.repo, allowOnceSubject, environment);
  if (permissionMode) baseRecord.permission_mode = permissionMode;
  if (effort) baseRecord.effort = effort;
  if (model) baseRecord.model = model;
  // The plan's grants as they are now: approved and open, or none (expired, changed after the yes).
  const repositoryGrants = baseRecord.plan_path && readActiveGrants(baseRecord.plan_path, environment).active ? readPlanGrantsFor(baseRecord.plan_path, baseRecord.repo, environment).repositoryGrants : [];
  // Only a stop that waits on the person (its question, or a guard's block) takes their reply as an
  // answer. A finished run resumed with a reply to a question the caller asked itself ("Sí,
  // actualízalo") read it as an answer to something in its own report (2026-12-09), so there it is a
  // new request, and a bare reply that does not say what to do makes it ask instead of guessing.
  const designsWaiting = (baseRecord.open_plans || []).filter((openPlan) => openPlan.status === 'ready');
  const hasOpenQuestion = Boolean(baseRecord.question) || baseRecord.status === 'blocked' || designsWaiting.length > 0;
  const answerIsVerbatim = hasOpenQuestion && isPersonAnswerVerbatim(answerText, callerSessionId, environment);
  baseRecord.answer_verbatim = answerIsVerbatim;
  saveRecord({ ...baseRecord, status: 'running', updated_at: new Date().toISOString() }, environment);
  const openQuestionText = baseRecord.question || (designsWaiting.length > 0 ? `approve the design ${designsWaiting.map((openPlan) => openPlan.path).join(', ')}?` : null);
  const resumeText = [
    hasOpenQuestion
      ? `${openQuestionText ? `Your question was: ${openQuestionText}\n` : ''}The person answered: ${String(answerText).trim()}`
      : `You had no open question: this is a new request from the caller: ${String(answerText).trim()}\nIf it does not say what to do (a bare yes or no), do not guess what it refers to: stop with needs-input and ask what is wanted.`,
    ...(allowOnceSubject ? [`They confirmed this action once; run it exactly as written: ${allowOnceSubject}`] : []),
    'Carry on and finish as described before (status done, or needs-input and the question), with the complete report in your structured result: the caller receives only that, so repeat what an earlier report said instead of pointing to it.',
  ].join('\n');
  const commandResult = runClaude({
    repoRoot: baseRecord.repo,
    sessionId,
    claudeArguments: ['-p', ...allowedToolArguments([...toAllowedToolRules(repositoryGrants), ...allowOnceToolRules(allowOnceSubject)]), ...unattendedArguments(), '--output-format', 'json', '--resume', sessionId, ...permissionArguments(permissionMode || baseRecord.permission_mode), ...modelArguments({ effort: baseRecord.effort, model: baseRecord.model }), ...promptArguments(resumeText)],
    claudeCommand: claudeCommand || baseRecord.claude_command,
    environment,
    runCommand,
    timeoutMinutes,
    extraEnvironment: answerIsVerbatim ? { AI1_PERSON_ANSWER: String(answerText).trim() } : {},
  });
  return finishRun({ baseRecord, commandResult, runCommand, environment });
}

// The delegations recorded on this machine, newest first: repo, status (`running` while it works), plan,
// and minutes since its transcript last changed, so the person sees work that has no window.
export function listDelegations({ environment = process.env, now = Date.now(), limit = 20 } = {}) {
  return readAllDelegationRecords(environment)
    .sort((firstRecord, secondRecord) => String(secondRecord.updated_at || secondRecord.started_at).localeCompare(String(firstRecord.updated_at || firstRecord.started_at)))
    .slice(0, limit)
    .map((delegationRecord) => {
      const transcriptPath = findTranscriptPath(delegationRecord.session_id, environment);
      const lastActivityMilliseconds = transcriptPath ? statSync(transcriptPath).mtimeMs : Date.parse(delegationRecord.updated_at || delegationRecord.started_at);
      return {
        session_id: delegationRecord.session_id,
        repo: delegationRecord.repo,
        status: delegationRecord.status,
        plan: delegationRecord.plan_path || delegationRecord.design_for || null,
        minutes_since_activity: Number.isFinite(lastActivityMilliseconds) ? Math.round((now - lastActivityMilliseconds) / 60_000) : null,
        started_at: delegationRecord.started_at,
      };
    });
}
