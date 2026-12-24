import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runHookEvent } from '../src/core/dispatcher.mjs';
import { runMaintainCommand } from '../src/cli/maintain-command.mjs';
import { runMaintenanceReminder } from '../src/maintenance/maintenance-reminder.mjs';
import { readPersonState, readPersonProfile } from '../src/core/person-project.mjs';
import { createTemporaryProject } from './helpers.mjs';
import { findMaintenanceTask, STACK_DECISION_PATH } from '../src/maintenance/maintenance-tasks.mjs';
import { initProjectContext } from '../src/okf/okf-project.mjs';

const AI1_CLI = fileURLToPath(new URL('../bin/ai1', import.meta.url));

// The person's own git config must not decide these tests.
const emptyGitConfigPath = join(mkdtempSync(join(tmpdir(), 'ai1-gitconfig-')), 'gitconfig');
writeFileSync(emptyGitConfigPath, '');
process.env.GIT_CONFIG_GLOBAL = emptyGitConfigPath;
process.env.GIT_CONFIG_NOSYSTEM = '1';

const BUNDLE_INDEX = '---\nokf_version: "0.2"\n---\n\n# Demo bundle\n';
const DRIFTING_CLAUDE_MD = '# Demo\nRead `.ai1/okf/index.md` first.\nOld: `backend/old_module.py`.\n';

// A git repo with a bundle, a CLAUDE.md that drifts from it and the given person's git email.
function createDriftingRepo(personEmail, ai1Config) {
  const projectRoot = createTemporaryProject(ai1Config);
  mkdirSync(join(projectRoot, '.ai1', 'okf'), { recursive: true });
  writeFileSync(join(projectRoot, '.ai1', 'okf', 'index.md'), BUNDLE_INDEX);
  writeFileSync(join(projectRoot, 'CLAUDE.md'), DRIFTING_CLAUDE_MD);
  execFileSync('git', ['-C', projectRoot, 'init', '-q'], { stdio: 'ignore' });
  execFileSync('git', ['-C', projectRoot, 'config', 'user.email', personEmail], { stdio: 'ignore' });
  return projectRoot;
}

function startSession(projectRoot) {
  const hookOptions = {
    environment: { CLAUDE_PLUGIN_DATA: mkdtempSync(join(tmpdir(), 'ai1-data-')) },
    homeDirectory: mkdtempSync(join(tmpdir(), 'ai1-home-')),
    reportInternalError: (errorMessage) => { throw new Error(errorMessage); },
  };
  return JSON.stringify(runHookEvent('SessionStart', { session_id: 'session-1', cwd: projectRoot, source: 'startup' }, hookOptions) || {});
}

test('maintenance: the CLAUDE.md drift hint reaches only the maintainers listed, case-insensitive [person-project:S1]', () => {
  const ai1Config = { maintainers: ['ana@x.com'] };
  assert.doesNotMatch(startSession(createDriftingRepo('bob@x.com', ai1Config)), /CLAUDE\.md drifts from the bundle/);
  assert.match(startSession(createDriftingRepo('Ana@x.com', ai1Config)), /CLAUDE\.md drifts from the bundle/);
  assert.match(startSession(createDriftingRepo('bob@x.com', {})), /CLAUDE\.md drifts from the bundle/);
});

test('maintenance: ai1 maintain off silences a task for good for that person, and lists it off [person-project:S2]', () => {
  const projectRoot = createDriftingRepo('ana@x.com', { maintainers: ['ana@x.com'] });
  assert.equal(runMaintainCommand(projectRoot, ['off', 'claude-md-drift']).exitCode, 0);
  assert.doesNotMatch(startSession(projectRoot), /CLAUDE\.md drifts from the bundle/);
  assert.match(runMaintainCommand(projectRoot, []).output, /claude-md-drift \(condition\): off/);
  assert.deepEqual(readPersonProfile(projectRoot).tasks['claude-md-drift'], { mode: 'off' });
});

test('maintenance: snooze hides a task until the date, on brings it back, unknown tasks are refused', () => {
  const projectRoot = createDriftingRepo('ana@x.com', {});
  // A date far ahead: the session start below reads the real clock, so the snooze must not have expired.
  const snoozeResult = runMaintainCommand(projectRoot, ['snooze', 'claude-md-drift', '3'], new Date('2099-11-18T00:00:00Z'));
  assert.match(snoozeResult.output, /snoozed until 2099-11-21/);
  assert.doesNotMatch(startSession(projectRoot), /CLAUDE\.md drifts from the bundle/);
  runMaintainCommand(projectRoot, ['on', 'claude-md-drift']);
  assert.match(startSession(projectRoot), /CLAUDE\.md drifts from the bundle/);
  assert.throws(() => runMaintainCommand(projectRoot, ['off', 'nope']), /unknown maintenance task "nope"/);
  assert.equal(runMaintainCommand(projectRoot, ['snooze']).exitCode, 1);
});

test('maintenance: with the maintenance feature off, the drift hint reaches everyone as before', () => {
  assert.match(startSession(createDriftingRepo('bob@x.com', { maintainers: ['ana@x.com'], features: { maintenance: false } })), /CLAUDE\.md drifts from the bundle/);
});

function createRepoWithStaleLaterEntry(personEmail, ai1Config) {
  const projectRoot = createDriftingRepo(personEmail, ai1Config);
  mkdirSync(join(projectRoot, '.ai1', 'later'), { recursive: true });
  writeFileSync(join(projectRoot, '.ai1', 'later', '0001-old-idea.md'),
    '---\nnumber: 1\ntitle: Old idea\nsize: idea\nstatus: draft\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\n# Later 0001: Old idea\n');
  return projectRoot;
}

test('maintenance-reminder: a periodic task is told once, then waits for days and session starts [retire-watches-routines:S2]', () => {
  const projectRoot = createRepoWithStaleLaterEntry('ana@x.com', {});
  const noticeAt = (isoDate) => JSON.stringify(runMaintenanceReminder({ hookInput: { source: 'startup' }, config: {}, projectRoot, sharedRoot: projectRoot, now: new Date(isoDate) }));
  const firstNotice = noticeAt('2026-11-18T00:00:00Z');
  assert.match(firstNotice, /ai1\/maintenance: .*later-backlog: 1 later entry open and untouched for over 60 days \(0001\)/);
  assert.match(firstNotice, /ai1 maintain snooze <id>.*ai1 maintain off <id>/);
  assert.doesNotMatch(noticeAt('2026-11-30T00:00:00Z'), /later-backlog/, 'days passed but only 1 session start since the notice');
  assert.doesNotMatch(noticeAt('2026-11-30T00:00:00Z'), /later-backlog/);
  assert.match(noticeAt('2026-11-30T00:00:00Z'), /later-backlog/, '3 session starts and 7 days since the notice');
  assert.equal(readPersonState(projectRoot).maintenance.tasks['later-backlog'].lastNotified, '2026-11-30T00:00:00.000Z');
  assert.equal(readPersonState(projectRoot).maintenance.sessionStarts, 4);
  assert.match(runMaintainCommand(projectRoot, [], new Date('2026-11-30T00:00:00Z')).output, /later-backlog \(periodic\): notify, last told 2026-11-30/);
});

test('maintenance-reminder: silent for developers, on resumed sessions, once muted and with the maintenance feature off [retire-watches-routines:S2]', () => {
  const developerRoot = createRepoWithStaleLaterEntry('bob@x.com', { maintainers: ['ana@x.com'] });
  assert.equal(runMaintenanceReminder({ hookInput: { source: 'startup' }, config: { maintainers: ['ana@x.com'] }, projectRoot: developerRoot, sharedRoot: developerRoot }).kind, 'allow');
  const maintainerRoot = createRepoWithStaleLaterEntry('ana@x.com', {});
  assert.equal(runMaintenanceReminder({ hookInput: { source: 'resume' }, config: {}, projectRoot: maintainerRoot, sharedRoot: maintainerRoot }).kind, 'allow');
  runMaintainCommand(maintainerRoot, ['off', 'later-backlog']);
  assert.equal(runMaintenanceReminder({ hookInput: { source: 'startup' }, config: {}, projectRoot: maintainerRoot, sharedRoot: maintainerRoot }).kind, 'allow');
  const switchedOffRoot = createRepoWithStaleLaterEntry('ana@x.com', { features: { maintenance: false } });
  assert.doesNotMatch(startSession(switchedOffRoot), /later-backlog/);
  assert.match(startSession(createRepoWithStaleLaterEntry('ana@x.com', {})), /ai1\/maintenance: .*later-backlog/, 'wired as a SessionStart module of the maintenance feature');
});

test('retired commands: ai1 watch and ai1 routine answer in one line that they were retired, exit 1 [retire-watches-routines:S3]', () => {
  const projectRoot = createDriftingRepo('ana@x.com', {});
  for (const [commandName, expectedText] of [['watch', /ai1 watch was retired in v0\.69\.0/], ['routine', /ai1 routine was retired in v0\.69\.0.*ai1 maintain/]]) {
    const cliRun = spawnSync('node', [AI1_CLI, commandName, 'list'], { cwd: projectRoot, encoding: 'utf8' });
    assert.equal(cliRun.status, 1);
    assert.match(cliRun.stderr, expectedText);
  }
});

test('stack-review: once the project context is started, says when there is no stack decision or it is over 90 days old; silent otherwise', () => {
  const stackReviewTask = findMaintenanceTask('stack-review');
  assert.deepEqual([stackReviewTask.kind, stackReviewTask.feature, stackReviewTask.everyDays], ['periodic', 'okf', 30]);
  const projectRoot = createDriftingRepo('ana@x.com', {});
  const bundleDirectory = join(projectRoot, '.ai1', 'okf');
  const now = new Date('2026-12-24T00:00:00Z');
  assert.equal(stackReviewTask.check({ projectRoot, now }), null, 'project context not started');
  initProjectContext(bundleDirectory, { projectTitle: 'Shop', now });
  assert.match(stackReviewTask.check({ projectRoot, now }), /no stack decision \(\.ai1\/okf\/decisions\/stack-choice\.md\): offer a stack review/);
  mkdirSync(join(bundleDirectory, 'decisions'), { recursive: true });
  const writeStackDecision = (dateLines) => writeFileSync(join(bundleDirectory, STACK_DECISION_PATH), `---\ntype: Decision\ntitle: Stack\n${dateLines}\n---\n\n# Decision\n`);
  writeStackDecision("generated:\n  by: human:ana\n  at: '2026-11-01T00:00:00Z'");
  assert.equal(stackReviewTask.check({ projectRoot, now }), null, 'looked at 53 days ago');
  writeStackDecision("generated:\n  by: human:ana\n  at: '2026-08-01T00:00:00Z'");
  assert.match(stackReviewTask.check({ projectRoot, now }), /over 90 days ago: check its "Revisit when" thresholds/);
  writeStackDecision("timestamp: '2026-08-01T00:00:00Z'");
  assert.match(stackReviewTask.check({ projectRoot, now }), /over 90 days ago/, 'v0.1 timestamp');
});

test('a push to the trunk adds no release line any more [retire-watches-routines:S5]', () => {
  const projectRoot = createDriftingRepo('ana@x.com', {});
  const hookOptions = { environment: { CLAUDE_PLUGIN_DATA: mkdtempSync(join(tmpdir(), 'ai1-data-')) }, homeDirectory: mkdtempSync(join(tmpdir(), 'ai1-home-')), reportInternalError: (errorMessage) => { throw new Error(errorMessage); } };
  const pushPayload = { session_id: 'session-1', hook_event_name: 'PostToolUse', cwd: projectRoot, tool_name: 'Bash', tool_input: { command: 'git push origin main' }, tool_response: { stdout: '', stderr: '' } };
  assert.doesNotMatch(JSON.stringify(runHookEvent('PostToolUse', pushPayload, hookOptions) || {}), /release to production|watches-follow-release/);
});
