import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listDelegations, startDelegation } from '../src/delegate/delegate-session.mjs';
import { rememberPermissionMode } from '../src/delegate/delegate-state.mjs';
import { ONE_LEVEL_REFUSAL, runDelegateCommand } from '../src/cli/delegate-command.mjs';
import { runForkCommand } from '../src/cli/fork-command.mjs';
import { listGrantsUsed } from '../src/delegate/delegate-report.mjs';
import { recordGrantApproval } from '../src/sizing/plan-grants.mjs';

function createRepository(parentDirectory, repoName) {
  const repoRoot = join(parentDirectory, repoName);
  mkdirSync(join(repoRoot, '.ai1'), { recursive: true });
  writeFileSync(join(repoRoot, '.ai1', 'config.json'), JSON.stringify({ features: {} }));
  writeFileSync(join(repoRoot, '.gitignore'), '.ai1/work/\n');
  execFileSync('git', ['init', '-q', '-b', 'main', repoRoot]);
  execFileSync('git', ['-C', repoRoot, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.']);
  execFileSync('git', ['-C', repoRoot, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  return repoRoot;
}

const PLAN_TEXT = `---
title: Engine change
status: approved
permission_mode: auto
---

# Grants
- engine: push main
- engine: run "./scripts/deploy.sh production"
`;

function createWorkspace() {
  const workspaceRoot = realpathSync(mkdtempSync(join(tmpdir(), 'ai1-conductor-')));
  const conductorRoot = createRepository(workspaceRoot, 'conductor');
  const engineRoot = createRepository(workspaceRoot, 'engine');
  const planPath = join(conductorRoot, '.ai1', 'work', 'engine-change', 'plan.md');
  mkdirSync(join(planPath, '..'), { recursive: true });
  writeFileSync(planPath, PLAN_TEXT);
  const environment = { AI1_DECISION_LOG: '0', CLAUDE_PLUGIN_DATA: join(workspaceRoot, '.plugin-data'), CLAUDE_PROJECT_DIR: conductorRoot, CLAUDE_CODE_SESSION_ID: 'conductor-session' };
  return { workspaceRoot, conductorRoot, engineRoot, planPath, environment };
}

function fakeRunner(respond) {
  const claudeCalls = [];
  const runCommand = (programName, programArguments, commandOptions = {}) => {
    if (programName === 'claude') {
      claudeCalls.push({ programArguments, commandOptions });
      return respond(programArguments);
    }
    const commandResult = spawnSync(programName, programArguments, { cwd: commandOptions.cwd, encoding: 'utf8' });
    return { status: commandResult.status ?? 1, stdout: commandResult.stdout || '', stderr: commandResult.stderr || '' };
  };
  return { runCommand, claudeCalls };
}

function claudeDone(programArguments) {
  const sessionId = programArguments[programArguments.indexOf('--session-id') + 1];
  return { status: 0, stdout: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, permission_denials: [], session_id: sessionId, structured_output: { status: 'done', report: 'Pushed.' } }), stderr: '' };
}

test('a delegation started with an approved plan carries its grants: allow rules for the classifier, the push in its protocol, the plan mode [conductor-grants:S1] [conductor-grants:S8]', () => {
  const { engineRoot, planPath, environment } = createWorkspace();
  const { runCommand, claudeCalls } = fakeRunner(claudeDone);
  assert.throws(() => startDelegation({ targetDirectory: engineRoot, taskText: 'Change it', planPath, environment, runCommand }), /not approved this plan/);
  recordGrantApproval(planPath, environment);
  const delegationRecord = startDelegation({ targetDirectory: engineRoot, taskText: 'Change it', planPath, environment, runCommand });
  const programArguments = claudeCalls[0].programArguments;
  const allowedIndex = programArguments.indexOf('--allowedTools');
  assert.deepEqual(programArguments.slice(allowedIndex + 1, allowedIndex + 6), ['Bash(git push origin main)', 'Bash(git push -u origin main)', 'Bash(git push origin HEAD:main)', 'Bash(./scripts/deploy.sh production)', 'Bash(./scripts/deploy.sh production *)']);
  assert.equal(programArguments[allowedIndex + 6], '--permission-prompts', 'an option with one value follows, so the prompt is not taken as a rule');
  assert.equal(programArguments[programArguments.indexOf('--permission-mode') + 1], 'auto', 'the plan mode');
  const promptText = programArguments.at(-1);
  assert.match(promptText, /run exactly `git push origin main` yourself/);
  assert.doesNotMatch(promptText, /Do not push\.\n/);
  assert.match(promptText, /Run the task through to the end without stopping between steps/);
  assert.deepEqual(delegationRecord.grants, ['engine: push main', 'engine: run "./scripts/deploy.sh production"']);
});

test('a brief that starts with frontmatter dashes reaches claude as the prompt, after --, never as an option (issue #13)', () => {
  const { engineRoot, planPath, environment } = createWorkspace();
  recordGrantApproval(planPath, environment);
  const { runCommand, claudeCalls } = fakeRunner(claudeDone);
  const briefPath = join(engineRoot, '.ai1', 'work', 'part', 'plan.md');
  mkdirSync(join(briefPath, '..'), { recursive: true });
  writeFileSync(briefPath, '---\ntitle: engine part\nstatus: ready\n---\n# Steps\n- [ ] 1. build it\n');
  startDelegation({ targetDirectory: engineRoot, briefPath, planPath, environment, runCommand });
  const programArguments = claudeCalls[0].programArguments;
  assert.equal(programArguments.at(-2), '--');
  assert.match(programArguments.at(-1), /^---\ntitle: engine part/);
});

test('the delegated session reports which grants its commands used [conductor-grants:S1]', () => {
  const { workspaceRoot } = createWorkspace();
  const transcriptPath = join(workspaceRoot, 'child.jsonl');
  const toolUse = (commandText) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: commandText } }] } });
  writeFileSync(transcriptPath, [toolUse('npm test'), toolUse('git push origin main'), toolUse('git push --force origin main')].join('\n') + '\n');
  const sessionGrants = [{ kind: 'push', branch: 'main', text: 'engine: push main' }, { kind: 'run', prefixWords: ['./deploy.sh', 'prod'], text: 'engine: run "./deploy.sh prod"' }];
  assert.deepEqual(listGrantsUsed(transcriptPath, sessionGrants), ['engine: push main']);
});

test('a delegated session cannot delegate or fork again; it hands the need back to the conversation in charge [conductor-grants:S5]', () => {
  const { conductorRoot, engineRoot, environment } = createWorkspace();
  const delegatedEnvironment = { ...environment, AI1_DELEGATION: 'child-1' };
  const readOption = (optionName) => (optionName === '--cwd' ? engineRoot : undefined);
  assert.throws(() => runDelegateCommand(conductorRoot, ['--cwd', engineRoot, 'Do it'], { readOption, environment: delegatedEnvironment, writeOutput: () => {}, writeNotice: () => {} }), /status needs-input and the question `<repo> needs <the change>`/);
  assert.throws(() => runForkCommand(conductorRoot, ['brief', 'x'], { readOption: () => undefined, environment: delegatedEnvironment, writeOutput: () => {} }), (thrownError) => thrownError.message === ONE_LEVEL_REFUSAL);
});

test('an approved plan with "<repo>: edit here" lets the conversation in charge edit that repo directly, under its guards [conductor-grants:S6]', async () => {
  const foreignRepoModule = (await import('../src/delegate/foreign-repo.mjs')).default;
  const { conductorRoot, engineRoot, planPath, environment } = createWorkspace();
  writeFileSync(join(engineRoot, '.ai1', 'config.json'), JSON.stringify({ features: {}, modules: { 'foreign-repo': { hot_max_files: 0 } } }));
  writeFileSync(planPath, PLAN_TEXT.replace('- engine: push main', '- engine: push main\n- engine: edit here'));
  const editEngine = () => foreignRepoModule.run({ hookInput: { session_id: 'conductor-session', cwd: conductorRoot, tool_name: 'Edit', tool_input: { file_path: join(engineRoot, 'app.py'), old_string: 'a', new_string: 'b' }, permission_mode: 'auto' }, projectRoot: conductorRoot, config: { features: {} }, environment });
  assert.equal(editEngine().kind, 'deny', 'not approved yet: delegate it');
  recordGrantApproval(planPath, environment);
  assert.notEqual(editEngine().kind, 'deny', 'the approved plan says to edit it here');
});

test('an approved plan runs through: the design skill and the delegated protocol stop only at consent steps, failures or off-plan needs [conductor-grants:S7]', () => {
  const designSkillText = readFileSync(new URL('../skills/sizing-design-before-code/SKILL.md', import.meta.url), 'utf8');
  assert.match(designSkillText, /run the plan through without the person pushing it/);
  assert.match(designSkillText, /Stop and ask only at a `\(consent\)` step, when a check fails/);
  assert.match(designSkillText, /"step N of M"/);
  assert.match(designSkillText, /--plan <this joint plan> --brief <its sub-plan path>/);
  const delegateSkillText = readFileSync(new URL('../skills/session-delegate-change/SKILL.md', import.meta.url), 'utf8');
  assert.match(delegateSkillText, /only `--plan`\ncarries an approval/);
});

test('ai1 delegate says how long the run may take, so the tool call that runs it is not cut first [conductor-grants:S9]', () => {
  const { conductorRoot, engineRoot, environment } = createWorkspace();
  rememberPermissionMode('conductor-session', 'auto', environment);
  const { runCommand } = fakeRunner(claudeDone);
  const notices = [];
  const readOption = (optionName) => ({ '--cwd': engineRoot, '--timeout': '90' })[optionName];
  runDelegateCommand(conductorRoot, ['--cwd', engineRoot, '--timeout', '90', 'Do it'], { readOption, environment, runCommand, writeOutput: () => {}, writeNotice: (noticeText) => notices.push(noticeText) });
  assert.match(notices.join('\n'), /up to 90 minutes; give the tool call that runs it a longer timeout \(5700000 ms\)/);
  assert.match(notices.join('\n'), /arm the Monitor tool with `ai1 delegate watch`/, 'every run reminds the watch, whatever skill text the conversation has');
});

test('ai1 delegate list shows the delegations of this machine, a running one included [conductor-grants:S10]', () => {
  const { engineRoot, environment } = createWorkspace();
  rememberPermissionMode('conductor-session', 'auto', environment);
  let listedWhileRunning = null;
  const { runCommand } = fakeRunner((programArguments) => {
    listedWhileRunning = listDelegations({ environment });
    return claudeDone(programArguments);
  });
  const delegationRecord = startDelegation({ targetDirectory: engineRoot, taskText: 'Do it', callerSessionId: 'conductor-session', environment, runCommand });
  assert.equal(listedWhileRunning[0].status, 'running');
  assert.equal(listedWhileRunning[0].repo, engineRoot);
  const outputs = [];
  runDelegateCommand(engineRoot, ['list'], { readOption: () => undefined, environment, writeOutput: (outputText) => outputs.push(outputText) });
  const listed = JSON.parse(outputs[0]);
  assert.equal(listed[0].session_id, delegationRecord.session_id);
  assert.equal(listed[0].status, 'done');
  assert.equal(typeof listed[0].minutes_since_activity, 'number');
  assert.ok(readFileSync(delegationRecord.record_path, 'utf8').includes('"timeout_minutes": 60'));
});
