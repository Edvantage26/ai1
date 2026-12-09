import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DELEGATE_RESULT_SCHEMA, closeDelegation, compactRecordForCaller, interpretRun, isPersonAnswerVerbatim, resumeDelegation, startDelegation } from '../src/delegate/delegate-session.mjs';
import { rememberPermissionMode } from '../src/delegate/delegate-state.mjs';
import { runDelegateCommand } from '../src/cli/delegate-command.mjs';
import dangerModule from '../src/guards/danger.mjs';
import { runHookEvent } from '../src/core/dispatcher.mjs';
import { dispatchHookEvent } from '../src/core/hook-dispatch.mjs';
import { hashContractSection } from '../src/sizing/joint-plans.mjs';

function runGit(repoRoot, gitArguments) {
  return execFileSync('git', ['-C', repoRoot, '-c', 'user.name=t', '-c', 'user.email=t@t', ...gitArguments], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function createRepository(parentDirectory, repoName, ai1Config) {
  const repoRoot = join(parentDirectory, repoName);
  mkdirSync(repoRoot, { recursive: true });
  writeFileSync(join(repoRoot, 'README.md'), 'hello\n');
  if (ai1Config) {
    mkdirSync(join(repoRoot, '.ai1'), { recursive: true });
    writeFileSync(join(repoRoot, '.ai1', 'config.json'), JSON.stringify(ai1Config));
    writeFileSync(join(repoRoot, '.gitignore'), '.ai1/work/\n');
  }
  runGit(repoRoot, ['init', '-q', '-b', 'main']);
  runGit(repoRoot, ['add', '.']);
  runGit(repoRoot, ['commit', '-qm', 'init']);
  return repoRoot;
}

function createWorkspace() {
  const workspaceRoot = realpathSync(mkdtempSync(join(tmpdir(), 'ai1-delegate-')));
  const launchRoot = createRepository(workspaceRoot, 'launch', { features: {} });
  const targetRoot = createRepository(workspaceRoot, 'target', { features: {} });
  const environment = { AI1_DECISION_LOG: '0', CLAUDE_PLUGIN_DATA: join(workspaceRoot, '.plugin-data'), CLAUDE_PROJECT_DIR: launchRoot, CLAUDE_CODE_SESSION_ID: 'caller-session' };
  rememberPermissionMode('caller-session', 'auto', environment);
  return { workspaceRoot, launchRoot, targetRoot, environment };
}

// runCommand that runs git for real and answers `claude` with `respond(claudeArguments, options)`.
function fakeRunner(respond) {
  const claudeCalls = [];
  const runCommand = (programName, programArguments, commandOptions = {}) => {
    if (programName === 'claude' || programName === '/opt/bin/claude-wrapper') {
      claudeCalls.push({ programArguments, commandOptions });
      return respond(programArguments, commandOptions);
    }
    const commandResult = spawnSync(programName, programArguments, { cwd: commandOptions.cwd, encoding: 'utf8' });
    return { status: commandResult.status ?? 1, stdout: commandResult.stdout || '', stderr: commandResult.stderr || '' };
  };
  return { runCommand, claudeCalls };
}

function claudeJson(fields) {
  return { status: 0, stdout: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, permission_denials: [], ...fields }), stderr: '' };
}

function readSessionId(programArguments) {
  const optionIndex = programArguments.findIndex((programArgument) => programArgument === '--session-id' || programArgument === '--resume');
  return programArguments[optionIndex + 1];
}

test('a delegated change runs claude -p in the other repo and reports status, summary, commits and files [foreign-repo-delegation:S2]', () => {
  const { launchRoot, targetRoot, environment } = createWorkspace();
  rememberPermissionMode('caller-session', 'bypassPermissions', environment);
  const briefPath = join(launchRoot, 'brief.md');
  writeFileSync(briefPath, '# Add a changelog\n\nCreate CHANGELOG.md.\n');
  const { runCommand, claudeCalls } = fakeRunner((programArguments, commandOptions) => {
    writeFileSync(join(commandOptions.cwd, 'CHANGELOG.md'), '# Changelog\n');
    runGit(commandOptions.cwd, ['add', 'CHANGELOG.md']);
    runGit(commandOptions.cwd, ['commit', '-qm', 'docs: add changelog']);
    return claudeJson({ session_id: readSessionId(programArguments), structured_output: { status: 'done', report: 'Added CHANGELOG.md and committed it.' } });
  });
  const exitCode = runDelegateCommand(launchRoot, ['--cwd', targetRoot, '--brief', briefPath], { readOption: (optionName) => ({ '--cwd': targetRoot, '--brief': briefPath })[optionName], environment, runCommand, writeOutput: (outputText) => { claudeCalls.output = outputText; } });
  assert.equal(exitCode, 0);
  const delegationRecord = JSON.parse(claudeCalls.output);
  assert.equal(delegationRecord.status, 'done');
  assert.equal(delegationRecord.summary, 'Added CHANGELOG.md and committed it.');
  assert.equal(delegationRecord.repo, targetRoot);
  assert.deepEqual(delegationRecord.commits.map((delegatedCommit) => [delegatedCommit.branch, delegatedCommit.subject]), [['main', 'docs: add changelog']]);
  assert.deepEqual(delegationRecord.changed_files, ['CHANGELOG.md']);
  assert.ok(existsSync(join(environment.CLAUDE_PLUGIN_DATA, 'state', 'delegations', `${delegationRecord.session_id}.json`)), 'the result is saved in the state directory');
  const [{ programArguments, commandOptions }] = claudeCalls;
  assert.equal(commandOptions.cwd, targetRoot, 'runs in the other repository');
  assert.equal(commandOptions.extraEnvironment.CLAUDE_PROJECT_DIR, targetRoot, 'its hooks resolve the other repository');
  assert.equal(programArguments[0], '-p');
  assert.equal(programArguments[programArguments.indexOf('--output-format') + 1], 'json');
  assert.equal(programArguments[programArguments.indexOf('--permission-prompts') + 1], 'none', 'a prompt nobody answers is denied, not left hanging');
  assert.deepEqual(JSON.parse(programArguments[programArguments.indexOf('--json-schema') + 1]), DELEGATE_RESULT_SCHEMA, 'the result comes back validated');
  assert.ok(programArguments.includes('--session-id'));
  assert.equal(programArguments[programArguments.indexOf('--permission-mode') + 1], 'bypassPermissions', 'inherits the caller session\'s mode');
  assert.match(programArguments.at(-1), /Create CHANGELOG\.md[\s\S]*finish with status done/, 'the brief plus the protocol');
  assert.match(programArguments.at(-1), /If a tool is denied, stop at once/, 'stops early when it lacks permissions');
  assert.match(programArguments.at(-1), /`\.ai1\/work\/` is local scratch/, 'knows the work folder is not committed');
  assert.match(programArguments.at(-1), /structured result is the only thing the caller receives[\s\S]*never a reference to an earlier message/, 'the report is self-contained');
  assert.match(programArguments.at(-1), /has its own purpose[\s\S]*build the general form that fits/, 'pushes back on a task specific to the caller');
  assert.match(programArguments.at(-1), /also goes to another repository[\s\S]*done or is pending/, 'reports changes owed to another repository');
  assert.match(programArguments.at(-1), /plan step that says push or deploy is not an approval/, 'a plan step does not approve a push');
});

test('the delegated session knows it is delegated: no nudges for a person, and its verify and open plans reach the record [foreign-repo-hot-edits:S5]', () => {
  const { workspaceRoot, launchRoot, environment } = createWorkspace();
  const targetRoot = createRepository(workspaceRoot, 'verified-target', { features: {}, verify: ['npm test'] });
  const transcriptPath = join(workspaceRoot, 'delegated-transcript.jsonl');
  const nudgeModule = { id: 'reuse-check', personOnly: true, event: 'Stop', feature: 'reuse', run: () => ({ kind: 'block', moduleId: 'reuse-check', reason: 'Reuse: judge whether…' }) };
  let nudgeOutput;
  const { runCommand, claudeCalls } = fakeRunner((programArguments, commandOptions) => {
    // The delegated session: its ai1 sees AI1_DELEGATION, writes a plan, runs its verify and stops.
    const childEnvironment = { ...environment, ...commandOptions.extraEnvironment };
    const planDirectory = join(targetRoot, '.ai1', 'work', 'rename-column');
    mkdirSync(planDirectory, { recursive: true });
    writeFileSync(join(planDirectory, 'plan.md'), '---\ntitle: Rename the column\nstatus: ready\n---\n');
    const now = Date.now();
    writeFileSync(transcriptPath, [
      { type: 'assistant', timestamp: new Date(now - 2000).toISOString(), message: { content: [{ type: 'tool_use', id: 'plan-1', name: 'Write', input: { file_path: join(planDirectory, 'plan.md') } }] } },
      { type: 'assistant', timestamp: new Date(now - 1000).toISOString(), message: { content: [{ type: 'tool_use', id: 'verify-1', name: 'Bash', input: { command: 'npm test' } }] } },
      { type: 'user', timestamp: new Date(now).toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: 'verify-1', is_error: false, content: 'ok' }] } },
    ].map((transcriptEvent) => `${JSON.stringify(transcriptEvent)}\n`).join(''));
    const stopPayload = { session_id: readSessionId(programArguments), hook_event_name: 'Stop', cwd: targetRoot, transcript_path: transcriptPath };
    runHookEvent('Stop', stopPayload, { environment: childEnvironment, reportInternalError: () => {} });
    nudgeOutput = dispatchHookEvent('Stop', stopPayload, { environment: childEnvironment, moduleDefinitions: [nudgeModule], runnableModules: [nudgeModule], reportInternalError: () => {} });
    return claudeJson({ session_id: readSessionId(programArguments), structured_output: { status: 'needs-input', report: 'Planned the rename.', question: '¿apruebas el plan?' } });
  });
  const delegationRecord = startDelegation({ targetDirectory: targetRoot, taskText: 'Rename the column', launchRoot, callerSessionId: 'caller-session', environment, runCommand });
  assert.equal(claudeCalls[0].commandOptions.extraEnvironment.AI1_DELEGATION, delegationRecord.session_id, 'the delegated session is told it is delegated');
  assert.equal(nudgeOutput, null, 'a nudge meant for the person stays silent there');
  assert.equal(delegationRecord.verify, 'passed');
  assert.deepEqual(delegationRecord.open_plans.map((openPlan) => [openPlan.slug, openPlan.status]), [['rename-column', 'ready']]);
  assert.equal(delegationRecord.status, 'needs-input', 'the status the agent wrote stays next to what ai1 reports');
  const shownOutput = [];
  runDelegateCommand(launchRoot, ['show', delegationRecord.session_id], { environment, writeOutput: (outputText) => shownOutput.push(outputText) });
  assert.match(shownOutput.join('\n'), /"verify": "passed"/);
});

test('a design session for a joint plan gets the design-only protocol and returns its sub-plan, linked back and pinned to the contract [joint-plans:S1]', () => {
  const { workspaceRoot, launchRoot, environment } = createWorkspace();
  const engineRoot = createRepository(workspaceRoot, 'engine', { features: {} });
  const jointPlanDirectory = join(launchRoot, '.ai1', 'work', 'tenant-options');
  mkdirSync(jointPlanDirectory, { recursive: true });
  const jointPlanPath = join(jointPlanDirectory, 'plan.md');
  writeFileSync(jointPlanPath, '---\ntitle: Tenant options\nstatus: draft\n---\n# Goal\nX.\n\n# Contract\nPOST /chat accepts `tenant_options`.\n');
  const contractHash = hashContractSection(readFileSync(jointPlanPath, 'utf8'));
  const subplanPath = join(engineRoot, '.ai1', 'work', 'tenant-options', 'plan.md');
  const transcriptPath = join(workspaceRoot, 'design-transcript.jsonl');
  const { runCommand, claudeCalls } = fakeRunner((programArguments, commandOptions) => {
    const promptText = programArguments.at(-1);
    assert.match(promptText, /Design only: .*change no code/);
    assert.ok(promptText.includes(`at \`${subplanPath}\``), 'names where the sub-plan goes: the main checkout');
    assert.ok(promptText.includes(`\`parent: ${jointPlanPath}\``) && promptText.includes(`\`contract: ${contractHash}\``));
    assert.match(promptText, /Objections to the contract:/);
    mkdirSync(join(engineRoot, '.ai1', 'work', 'tenant-options'), { recursive: true });
    writeFileSync(subplanPath, `---\ntitle: Engine part\nsize: plan\nstatus: ready\nparent: ${jointPlanPath}\ncontract: ${contractHash}\n---\n# Steps\n- [ ] 1. Accept it.\n`);
    writeFileSync(transcriptPath, `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: subplanPath } }] } })}\n`);
    runHookEvent('Stop', { session_id: readSessionId(programArguments), hook_event_name: 'Stop', cwd: engineRoot, transcript_path: transcriptPath }, { environment: { ...environment, ...commandOptions.extraEnvironment }, reportInternalError: () => {} });
    return claudeJson({ session_id: readSessionId(programArguments), structured_output: { status: 'done', report: 'Sub-plan written.\nObjections to the contract: none' } });
  });
  const briefPath = join(workspaceRoot, 'engine-brief.md');
  writeFileSync(briefPath, '# Engine part of tenant options\n');
  const shownOutput = [];
  runDelegateCommand(launchRoot, ['--cwd', engineRoot, '--brief', briefPath, '--design', '--joint', jointPlanPath], { readOption: (optionName) => ({ '--cwd': engineRoot, '--brief': briefPath, '--joint': jointPlanPath })[optionName], environment, runCommand, writeOutput: (outputText) => shownOutput.push(outputText) });
  assert.equal(claudeCalls.length, 1);
  const delegationRecord = JSON.parse(shownOutput.join('\n'));
  assert.equal(delegationRecord.status, 'done');
  assert.equal(delegationRecord.design_for, jointPlanPath);
  assert.deepEqual(delegationRecord.open_plans.map((openPlan) => [openPlan.path, openPlan.status, openPlan.parent, openPlan.contract]), [[subplanPath, 'ready', jointPlanPath, contractHash]]);
  assert.throws(() => runDelegateCommand(launchRoot, ['--cwd', engineRoot, '--design'], { readOption: (optionName) => ({ '--cwd': engineRoot })[optionName], environment, runCommand, writeOutput: () => {} }), /--design and --joint/);
});

test('a question stops the delegated session and the answer resumes the same one [foreign-repo-delegation:S3]', () => {
  const { launchRoot, targetRoot, environment } = createWorkspace();
  let turnNumber = 0;
  const { runCommand, claudeCalls } = fakeRunner((programArguments) => {
    turnNumber += 1;
    return claudeJson({ session_id: readSessionId(programArguments), structured_output: turnNumber === 1 ? { status: 'needs-input', report: 'I need a decision.', question: '¿borro la columna o la marco como obsoleta?' } : { status: 'done', report: 'Marked it obsolete.' } });
  });
  const firstRecord = startDelegation({ targetDirectory: targetRoot, taskText: 'Clean the old column', launchRoot, callerSessionId: 'caller-session', environment, runCommand });
  assert.equal(firstRecord.status, 'needs-input');
  assert.equal(firstRecord.question, '¿borro la columna o la marco como obsoleta?');
  const secondRecord = resumeDelegation({ sessionId: firstRecord.session_id, answerText: 'márcala como obsoleta', launchRoot, environment, runCommand });
  assert.equal(secondRecord.status, 'done');
  assert.equal(secondRecord.session_id, firstRecord.session_id);
  const resumeArguments = claudeCalls[1].programArguments;
  assert.equal(resumeArguments[resumeArguments.indexOf('--resume') + 1], firstRecord.session_id, 'resumes the same session');
  assert.match(resumeArguments.at(-1), /The person answered: márcala como obsoleta/);
  assert.match(resumeArguments.at(-1), /complete report in your structured result/, 'a resumed run also ends with the whole report');
});

test('a guard that asked shows as blocked; a confirmed command is allowed once in that session [foreign-repo-delegation:S3]', () => {
  const { launchRoot, targetRoot, environment } = createWorkspace();
  const blockedCommand = 'git reset --hard HEAD~1';
  const { runCommand, claudeCalls } = fakeRunner((programArguments) => claudeJson({
    session_id: readSessionId(programArguments),
    ...(claudeCalls.length === 1 ? { result: 'The guard refused the reset.' } : { structured_output: { status: 'done', report: 'Reset done.' } }),
    permission_denials: claudeCalls.length === 1 ? [{ tool_name: 'Bash', tool_use_id: 'toolu_1', tool_input: { command: blockedCommand } }] : [],
  }));
  const firstRecord = startDelegation({ targetDirectory: targetRoot, taskText: 'Undo the last commit', launchRoot, callerSessionId: 'caller-session', environment, runCommand });
  assert.equal(firstRecord.status, 'blocked');
  assert.match(firstRecord.question, /git reset --hard HEAD~1/);
  assert.deepEqual(firstRecord.denied, [{ tool: 'Bash', subject: blockedCommand }]);

  resumeDelegation({ sessionId: firstRecord.session_id, answerText: 'sí, hazlo', allowOnceSubject: blockedCommand, launchRoot, environment, runCommand });
  const resumedArguments = claudeCalls.at(-1).programArguments;
  assert.ok(resumedArguments.includes(`Bash(${blockedCommand})`), 'Claude Code\'s own prompt for it is allowed too, not only ai1\'s guard');
  const dangerInput = { hookInput: { session_id: firstRecord.session_id, cwd: targetRoot, tool_name: 'Bash', tool_input: { command: blockedCommand } }, projectRoot: targetRoot, moduleOptions: {}, environment };
  assert.equal(dangerModule.run(dangerInput).kind, 'allow', 'the confirmed command goes through once');
  assert.equal(dangerModule.run(dangerInput).kind, 'ask', 'and asks again the next time');
});

test('a run without a JSON result or a structured result is failed, with what is known [foreign-repo-delegation:S2]', () => {
  assert.equal(interpretRun({ status: 1, stdout: '', stderr: 'boom' }).status, 'failed');
  assert.match(interpretRun({ status: 1, stdout: '', stderr: 'boom' }).summary, /boom/);
  assert.equal(interpretRun(claudeJson({ subtype: 'error_max_turns', result: 'I did something, no result' })).status, 'failed');
  assert.equal(interpretRun(claudeJson({ structured_output: { status: 'maybe', report: 'x' } })).status, 'failed', 'a status outside the schema');
  assert.equal(interpretRun(claudeJson({ is_error: true, result: 'auth failed', structured_output: { status: 'done', report: 'x' } })).status, 'failed');
});

test('a Claude Code without --permission-prompts or --json-schema fails saying to update it', () => {
  const failedRun = interpretRun({ status: 1, stdout: '', stderr: "error: unknown option '--permission-prompts'" });
  assert.equal(failedRun.status, 'failed');
  assert.match(failedRun.summary, /needs Claude Code 2\.1\.259 or later[\s\S]*claude update/);
});

test('the structured result gives status, question and report; the result text is not read for them', () => {
  const structuredRun = interpretRun(claudeJson({ result: '{"status":"needs-input"}', structured_output: { status: 'needs-input', question: ' ¿sigo? ', report: 'Half done.' } }));
  assert.deepEqual([structuredRun.status, structuredRun.question, structuredRun.summary], ['needs-input', '¿sigo?', 'Half done.']);
});

test('a long report keeps its first sentence; only a very long one is cut, and says so', () => {
  const designReport = `The contract's field breaks the engine's rule.\n${'detail '.repeat(800)}`;
  assert.match(interpretRun(claudeJson({ structured_output: { status: 'done', report: designReport } })).summary, /^The contract's field breaks/);
  assert.match(interpretRun(claudeJson({ structured_output: { status: 'done', report: 'x'.repeat(20000) } })).summary, /^\[\.\.\.\] x/);
});

test('ai1 delegate allow records the person\'s words for this session [foreign-repo-delegation:S1]', () => {
  const { launchRoot, targetRoot, environment } = createWorkspace();
  let printedText = '';
  runDelegateCommand(launchRoot, ['allow', targetRoot, '--because', 'hazlo aquí'], { readOption: (optionName) => (optionName === '--because' ? 'hazlo aquí' : undefined), environment, writeOutput: (outputText) => { printedText = outputText; } });
  assert.deepEqual(JSON.parse(printedText), { allowed: targetRoot, because: 'hazlo aquí', session_id: 'caller-session' });
  const stateFiles = execFileSync('ls', [join(environment.CLAUDE_PLUGIN_DATA, 'state')], { encoding: 'utf8' });
  assert.match(stateFiles, /delegate-allow/);
  assert.match(readFileSync(join(environment.CLAUDE_PLUGIN_DATA, 'state', stateFiles.split('\n').find((fileName) => fileName.includes('delegate-allow'))), 'utf8'), /hazlo aquí/);
});

test('Claude is started with the given command, from --claude-command or AI1_CLAUDE_COMMAND, and a resume reuses it [foreign-repo-delegation:S2]', () => {
  const { launchRoot, targetRoot, environment } = createWorkspace();
  const programsRun = [];
  const { runCommand } = fakeRunner(() => claudeJson({ session_id: 'x', structured_output: { status: 'needs-input', report: 'Need one thing.', question: '¿sigo?' } }));
  const recordingRunner = (programName, programArguments, commandOptions) => {
    if (programName !== 'git') programsRun.push([programName, ...programArguments.slice(0, 2)]);
    return runCommand(programName, programArguments, commandOptions);
  };
  const firstRecord = startDelegation({ targetDirectory: targetRoot, taskText: 'Do it', claudeCommand: '/opt/bin/claude-wrapper --account work', launchRoot, callerSessionId: 'caller-session', environment, runCommand: recordingRunner });
  resumeDelegation({ sessionId: firstRecord.session_id, answerText: 'sí', launchRoot, environment, runCommand: recordingRunner });
  startDelegation({ targetDirectory: targetRoot, taskText: 'Do it', launchRoot, callerSessionId: 'caller-session', environment: { ...environment, AI1_CLAUDE_COMMAND: '/opt/bin/claude-wrapper' }, runCommand: recordingRunner });
  startDelegation({ targetDirectory: targetRoot, taskText: 'Do it', launchRoot, callerSessionId: 'caller-session', environment, runCommand: recordingRunner });
  assert.deepEqual(programsRun, [
    ['/opt/bin/claude-wrapper', '--account', 'work'],
    ['/opt/bin/claude-wrapper', '--account', 'work'],
    ['/opt/bin/claude-wrapper', '-p', '--permission-prompts'],
    ['claude', '-p', '--permission-prompts'],
  ]);
});

test('a delegation decided without touching the other repository inherits the mode the hook saw on the `ai1 delegate` call itself [foreign-repo-delegation:S3]', async () => {
  const { launchRoot, targetRoot, environment } = createWorkspace();
  const foreignRepoModule = (await import('../src/delegate/foreign-repo.mjs')).default;
  // no edit of targetRoot before: the only call the hook sees is the one that runs `ai1 delegate`, by its full path
  foreignRepoModule.run({ hookInput: { session_id: 'caller-session', cwd: launchRoot, tool_name: 'Bash', tool_input: { command: `/opt/ai1/bin/ai1 delegate --cwd ${targetRoot} --brief brief.md 2>&1 | tail -40` }, permission_mode: 'auto' }, projectRoot: launchRoot, config: { features: {} }, environment });
  const { runCommand, claudeCalls } = fakeRunner((programArguments) => claudeJson({ session_id: readSessionId(programArguments), structured_output: { status: 'done', report: 'Done.' } }));
  const delegationRecord = startDelegation({ targetDirectory: targetRoot, taskText: 'Do it', callerSessionId: 'caller-session', environment, runCommand });
  assert.equal(delegationRecord.permission_mode, 'auto');
  assert.equal(delegationRecord.warning, undefined, 'no "no permission mode" warning');
  assert.equal(claudeCalls[0].programArguments[claudeCalls[0].programArguments.indexOf('--permission-mode') + 1], 'auto');
});

test('from a Bash call (no CLAUDE_PROJECT_DIR, another folder) the mode the hook saw is inherited and the run can be resumed [foreign-repo-delegation:S3]', async () => {
  const { launchRoot, targetRoot, environment, workspaceRoot } = createWorkspace();
  const foreignRepoModule = (await import('../src/delegate/foreign-repo.mjs')).default;
  // the hook sees the session launched in launchRoot and records its mode when it refuses an edit
  foreignRepoModule.run({ hookInput: { session_id: 'caller-session', cwd: launchRoot, tool_name: 'Edit', tool_input: { file_path: join(targetRoot, 'README.md') }, permission_mode: 'bypassPermissions' }, projectRoot: launchRoot, config: { features: {} }, environment });
  const bashEnvironment = { ...environment };
  delete bashEnvironment.CLAUDE_PROJECT_DIR;
  let turnNumber = 0;
  const { runCommand, claudeCalls } = fakeRunner((programArguments) => {
    turnNumber += 1;
    return claudeJson({ session_id: readSessionId(programArguments), structured_output: turnNumber === 1 ? { status: 'needs-input', report: 'Q', question: '¿sigo?' } : { status: 'done', report: 'Done.' } });
  });
  const firstRecord = startDelegation({ targetDirectory: targetRoot, taskText: 'Do it', callerSessionId: 'caller-session', environment: bashEnvironment, runCommand });
  assert.equal(firstRecord.permission_mode, 'bypassPermissions');
  assert.equal(claudeCalls[0].programArguments[claudeCalls[0].programArguments.indexOf('--permission-mode') + 1], 'bypassPermissions');
  const outputs = [];
  runDelegateCommand(workspaceRoot, ['--resume', firstRecord.session_id, 'sí'], { readOption: (optionName) => (optionName === '--resume' ? firstRecord.session_id : undefined), environment: bashEnvironment, runCommand, writeOutput: (outputText) => outputs.push(outputText) });
  assert.equal(JSON.parse(outputs[0]).status, 'done', 'resumed from another folder');
});

test('without any mode a delegation refuses before starting and recommends auto; resume takes --permission-mode [conductor-grants:S4]', () => {
  const { targetRoot, environment } = createWorkspace();
  const { runCommand, claudeCalls } = fakeRunner((programArguments) => claudeJson({ session_id: readSessionId(programArguments), result: 'Blocked.', permission_denials: claudeCalls.length === 1 ? [{ tool_name: 'Write', tool_input: { file_path: '/x' } }] : [] }));
  assert.throws(() => startDelegation({ targetDirectory: targetRoot, taskText: 'Do it', callerSessionId: 'unknown-session', environment, runCommand }), /--permission-mode auto \(recommended/);
  assert.equal(claudeCalls.length, 0, 'nothing was started');
  const firstRecord = startDelegation({ targetDirectory: targetRoot, taskText: 'Do it', callerSessionId: 'unknown-session', permissionMode: 'default', environment, runCommand });
  assert.equal(firstRecord.permission_mode, 'default', 'an explicit default runs');
  const secondRecord = resumeDelegation({ sessionId: firstRecord.session_id, answerText: 'sigue', permissionMode: 'bypassPermissions', environment, runCommand });
  const resumeArguments = claudeCalls[1].programArguments;
  assert.equal(resumeArguments[resumeArguments.indexOf('--permission-mode') + 1], 'bypassPermissions');
  assert.equal(secondRecord.permission_mode, 'bypassPermissions');
  assert.equal(secondRecord.warning, undefined);
});

test('a delegation that overlapped another one in the same repo says so: their commits and verify on the final branch before pushing', () => {
  const { launchRoot, targetRoot, environment } = createWorkspace();
  const briefPath = join(launchRoot, 'brief.md');
  writeFileSync(briefPath, '# Review\n');
  const otherBriefPath = join(launchRoot, 'build-p.md');
  writeFileSync(otherBriefPath, '# Build P\n');
  let otherRecord = null;
  const { runCommand } = fakeRunner((programArguments, commandOptions) => {
    // While the review works, another delegation to the same repo commits and finishes.
    if (!otherRecord) {
      otherRecord = startDelegation({ targetDirectory: targetRoot, briefPath: otherBriefPath, permissionMode: 'auto', environment, runCommand: fakeRunner((otherArguments, otherOptions) => {
        writeFileSync(join(otherOptions.cwd, 'p.py'), 'print(1)\n');
        runGit(otherOptions.cwd, ['add', 'p.py']);
        runGit(otherOptions.cwd, ['commit', '-qm', 'feat: P']);
        return claudeJson({ session_id: readSessionId(otherArguments), structured_output: { status: 'done', report: 'Built P.' } });
      }).runCommand });
    }
    return claudeJson({ session_id: readSessionId(programArguments), structured_output: { status: 'done', report: 'Reviewed, tests green.' } });
  });
  const reviewRecord = startDelegation({ targetDirectory: targetRoot, briefPath, permissionMode: 'auto', environment, runCommand });
  assert.equal(reviewRecord.concurrent_delegations.length, 1);
  assert.equal(reviewRecord.concurrent_delegations[0].brief, 'build-p.md');
  assert.deepEqual(reviewRecord.concurrent_delegations[0].commits, otherRecord.commits.map((otherCommit) => otherCommit.sha));
  assert.match(reviewRecord.concurrency_warning, /build-p\.md \[done\]/);
  assert.ok(reviewRecord.concurrency_warning.includes(`ai1 verify --cwd ${targetRoot}`), 'asks to verify the final branch before pushing');
  const aloneRecord = startDelegation({ targetDirectory: createRepository(join(targetRoot, '..'), 'alone', { features: {} }), briefPath, permissionMode: 'auto', environment, runCommand: fakeRunner((programArguments) => claudeJson({ session_id: readSessionId(programArguments), structured_output: { status: 'done', report: 'ok' } })).runCommand });
  assert.equal(aloneRecord.concurrent_delegations, undefined, 'a delegation alone in its repo says nothing');
});

test('a stopped delegation that will not be resumed is closed with why, keeps its earlier status, and cannot be resumed', () => {
  const { targetRoot, environment } = createWorkspace();
  const { runCommand } = fakeRunner((programArguments) => claudeJson({ session_id: readSessionId(programArguments), structured_output: { status: 'needs-input', question: 'Approve the design?', report: 'Waiting.' } }));
  const waitingRecord = startDelegation({ targetDirectory: targetRoot, taskText: 'Build it', permissionMode: 'auto', environment, runCommand });
  assert.throws(() => closeDelegation(waitingRecord.session_id, '', environment), /say why/);
  const closedRecord = closeDelegation(waitingRecord.session_id, 'finished from the conversation in charge', environment);
  assert.equal(closedRecord.status, 'closed');
  assert.equal(closedRecord.closed_from, 'needs-input');
  assert.equal(closedRecord.closed_because, 'finished from the conversation in charge');
  assert.throws(() => resumeDelegation({ sessionId: waitingRecord.session_id, answerText: 'yes', environment, runCommand }), /was closed/);
});

test('effort and model go to the delegated run, are kept for its resume, and a wrong effort refuses before starting', () => {
  const { targetRoot, environment } = createWorkspace();
  const { runCommand, claudeCalls } = fakeRunner((programArguments) => claudeJson({ session_id: readSessionId(programArguments), structured_output: { status: 'needs-input', question: 'Which branch?', report: 'Waiting.' } }));
  const firstRecord = startDelegation({ targetDirectory: targetRoot, taskText: 'Rename the helper', permissionMode: 'auto', effort: 'low', model: 'sonnet', environment, runCommand });
  const startArguments = claudeCalls[0].programArguments;
  assert.equal(startArguments[startArguments.indexOf('--effort') + 1], 'low');
  assert.equal(startArguments[startArguments.indexOf('--model') + 1], 'sonnet');
  resumeDelegation({ sessionId: firstRecord.session_id, answerText: 'main', environment, runCommand });
  const resumeArguments = claudeCalls[1].programArguments;
  assert.equal(resumeArguments[resumeArguments.indexOf('--effort') + 1], 'low', 'the resume keeps the effort');
  assert.throws(() => startDelegation({ targetDirectory: targetRoot, taskText: 'x', permissionMode: 'auto', effort: 'tiny', environment, runCommand }), /--effort must be one of/);
  assert.equal(claudeCalls.length, 2, 'nothing ran for the wrong effort');
});

test('the caller gets the record without the start snapshot and at most 30 changed files; show keeps it whole', () => {
  const changedFiles = Array.from({ length: 45 }, (_, fileIndex) => `src/file-${fileIndex}.js`);
  const callerRecord = compactRecordForCaller({ session_id: 's-1', status: 'done', start_snapshot: { branchHeads: { main: 'abc' } }, changed_files: changedFiles });
  assert.equal(callerRecord.start_snapshot, undefined);
  assert.equal(callerRecord.changed_files.length, 30);
  assert.equal(callerRecord.changed_files_count, 45);
  assert.match(callerRecord.changed_files_note, /ai1 delegate show s-1/);
  assert.deepEqual(compactRecordForCaller({ session_id: 's-2', changed_files: ['a.js'] }).changed_files, ['a.js']);
});

test('a relayed answer counts as the person\'s own words only when it is their last message word for word', () => {
  const { workspaceRoot, environment } = createWorkspace();
  const projectsDirectory = join(workspaceRoot, '.claude', 'projects', 'launch');
  mkdirSync(projectsDirectory, { recursive: true });
  const transcriptLines = [
    { type: 'user', uuid: 'u1', message: { content: 'Diseña la lista cerrada' } },
    { type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { content: [{ type: 'text', text: '¿Lo apruebas?' }] } },
    { type: 'user', uuid: 'u2', parentUuid: 'a1', message: { content: 'Si  adelante' } },
    { type: 'user', uuid: 'u3', parentUuid: 'u2', message: { content: '<task-notification>done</task-notification>' } },
  ];
  writeFileSync(join(projectsDirectory, 'caller-session.jsonl'), transcriptLines.map((transcriptLine) => JSON.stringify(transcriptLine)).join('\n'));
  const checkEnvironment = { ...environment, CLAUDE_CONFIG_DIR: join(workspaceRoot, '.claude') };
  assert.equal(isPersonAnswerVerbatim('Si adelante', 'caller-session', checkEnvironment), true, 'spaces aside, notifications skipped');
  assert.equal(isPersonAnswerVerbatim('Sí, Edgar lo aprueba', 'caller-session', checkEnvironment), false, 'a paraphrase is not their words');
  assert.equal(isPersonAnswerVerbatim('Si adelante', null, checkEnvironment), false);
});

test('resuming a run with nothing open sends a new request, not the person\'s answer; a design waiting still takes their yes', () => {
  const { workspaceRoot, launchRoot, targetRoot, environment } = createWorkspace();
  const projectsDirectory = join(workspaceRoot, '.claude', 'projects', 'launch');
  mkdirSync(projectsDirectory, { recursive: true });
  writeFileSync(join(projectsDirectory, 'caller-session.jsonl'), `${JSON.stringify({ type: 'user', uuid: 'u1', message: { content: 'Sí, actualízalo' } })}\n`);
  const checkEnvironment = { ...environment, CLAUDE_CONFIG_DIR: join(workspaceRoot, '.claude') };
  const { runCommand, claudeCalls } = fakeRunner((programArguments) => claudeJson({ session_id: readSessionId(programArguments), structured_output: { status: 'done', report: 'Done.' } }));
  const finishedRecord = startDelegation({ targetDirectory: targetRoot, taskText: 'Ship the feature', launchRoot, callerSessionId: 'caller-session', environment: checkEnvironment, runCommand });
  const resumedRecord = resumeDelegation({ sessionId: finishedRecord.session_id, answerText: 'Sí, actualízalo', callerSessionId: 'caller-session', environment: checkEnvironment, runCommand });
  const resumePrompt = claudeCalls[1].programArguments.at(-1);
  assert.match(resumePrompt, /You had no open question: this is a new request from the caller: Sí, actualízalo/);
  assert.match(resumePrompt, /do not guess .* stop with needs-input/);
  assert.doesNotMatch(resumePrompt, /The person answered/);
  assert.equal(resumedRecord.answer_verbatim, false, 'a bare yes approves nothing there');
  assert.equal(claudeCalls[1].commandOptions.extraEnvironment.AI1_PERSON_ANSWER, undefined);

  const recordPath = join(checkEnvironment.CLAUDE_PLUGIN_DATA, 'state', 'delegations', `${finishedRecord.session_id}.json`);
  const savedRecord = JSON.parse(readFileSync(recordPath, 'utf8'));
  writeFileSync(recordPath, JSON.stringify({ ...savedRecord, open_plans: [{ slug: 'new-design', status: 'ready', path: join(targetRoot, '.ai1', 'work', 'new-design', 'plan.md') }] }));
  const approvedRecord = resumeDelegation({ sessionId: finishedRecord.session_id, answerText: 'Sí, actualízalo', callerSessionId: 'caller-session', environment: checkEnvironment, runCommand });
  assert.equal(approvedRecord.answer_verbatim, true, 'a design waiting is an open question');
  assert.match(claudeCalls[2].programArguments.at(-1), /Your question was: approve the design .*new-design\/plan\.md\?\nThe person answered: Sí, actualízalo/);
  assert.equal(claudeCalls[2].commandOptions.extraEnvironment.AI1_PERSON_ANSWER, 'Sí, actualízalo');
});
