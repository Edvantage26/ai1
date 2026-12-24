import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runHookEvent } from '../src/core/dispatcher.mjs';
import { listShellWriteTargets } from '../src/core/shell-writes.mjs';
import { isApprovalMessage } from '../src/sizing/sizing-approval.mjs';
import { listPlanSlugsWrittenBy, movePlansIntoWorktree, movePlansToMainCheckout } from '../src/sizing/sizing-work.mjs';
import { findPlanRootFor } from '../src/cli/verify-run.mjs';
import { createTemporaryProject } from './helpers.mjs';

function runGit(projectRoot, gitArguments) {
  execFileSync('git', ['-C', projectRoot, ...gitArguments], { stdio: 'ignore' });
}

function createSizingRepo(sizingConfig = {}) {
  const projectRoot = createTemporaryProject({ features: { okf: false, sizing: true }, verify: ['npm test'], ...sizingConfig });
  mkdirSync(join(projectRoot, 'src'));
  writeFileSync(join(projectRoot, 'src', 'app.js'), 'console.log(1);\n');
  runGit(projectRoot, ['init', '-q']);
  runGit(projectRoot, ['add', '.']);
  runGit(projectRoot, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  return projectRoot;
}

function hookOptions() {
  return {
    environment: { CLAUDE_PLUGIN_DATA: mkdtempSync(join(tmpdir(), 'ai1-data-')) },
    homeDirectory: mkdtempSync(join(tmpdir(), 'ai1-home-')),
    reportInternalError: (errorMessage) => { throw new Error(errorMessage); },
  };
}

function startSession(projectRoot, options, source = 'startup') {
  return runHookEvent('SessionStart', { session_id: 'session-1', cwd: projectRoot, source }, options);
}

function sendPrompt(projectRoot, options, promptText) {
  return runHookEvent('UserPromptSubmit', { session_id: 'session-1', cwd: projectRoot, prompt: promptText }, options);
}

function useTool(projectRoot, options, toolName, toolInput) {
  return runHookEvent('PreToolUse', { session_id: 'session-1', cwd: projectRoot, tool_name: toolName, tool_input: toolInput }, options);
}

function writePlan(projectRoot, slug, status, title = 'Billing export') {
  const planDirectory = join(projectRoot, '.ai1', 'work', slug);
  mkdirSync(planDirectory, { recursive: true });
  const planPath = join(planDirectory, 'plan.md');
  writeFileSync(planPath, `---\ntitle: ${title}\nstatus: ${status}\n---\n\n# Goal\nExport invoices.\n`);
  return planPath;
}

const editCode = (projectRoot) => ({ file_path: join(projectRoot, 'src', 'app.js'), old_string: '1', new_string: '2' });

test('sizing-brief: the recipe names the three sizes, the verify command and the deep skill [rename-lanes-to-sizing:S1] [session-start-diet:S3]', () => {
  const projectRoot = createSizingRepo();
  const contextText = startSession(projectRoot, hookOptions()).hookSpecificOutput.additionalContext;
  assert.ok(contextText.includes('Sizing: size every new task before acting and say the size in one line ("Size: quick, because ...").'));
  assert.match(contextText, /quick: .*run `npm test`/);
  assert.match(contextText, /plan: /);
  assert.match(contextText, /deep: .*\/ai1:sizing-design-before-code/);
  assert.match(contextText, /lightest size/);
  assert.match(contextText, /quick: .*resumed from the request and `git diff` alone/, 'quick is sized by the resume test');
  assert.match(contextText, /number of files never decides/);
  assert.match(contextText, /deep: .*concurrency.*no test would catch/, 'the fuller risk list reaches deep');
  assert.match(contextText, /Any plan ends with bullets of what will be done and "Data model:" its changes or "no changes"/, 'every plan closes with its summary and data model line');
  assert.equal(readFileSync(join(projectRoot, '.ai1', 'work', '.gitignore'), 'utf8'), '*\n', '.ai1/work ignores itself');
});

test('sizing-brief: a plan task checks what the request assumes against the code before starting [premise-check:S1]', () => {
  const contextText = startSession(createSizingRepo(), hookOptions()).hookSpecificOutput.additionalContext;
  assert.match(contextText, /plan: .*Check what the request assumes against the code; if wrong, stop and ask\. Then say the plan/);
});

test('sizing-brief: silent on resume, and off when the repo switches sizing off', () => {
  const projectRoot = createSizingRepo();
  assert.doesNotMatch(startSession(projectRoot, hookOptions(), 'resume').hookSpecificOutput.additionalContext, /Sizing:/);
  const plainRepo = createTemporaryProject({ features: { okf: false, sizing: false } });
  assert.doesNotMatch(startSession(plainRepo, hookOptions()).hookSpecificOutput.additionalContext, /Sizing:/);
});

test('sizing-brief: after compaction the active plan comes back with its progress', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  const planPath = writePlan(projectRoot, 'billing', 'approved');
  writeFileSync(join(projectRoot, '.ai1', 'work', 'billing', 'progress.md'), 'Step 1 - green - src/export.js\nStep 2 - green - src/csv.js\n');
  const contextText = startSession(projectRoot, options, 'compact').hookSpecificOutput.additionalContext;
  assert.match(contextText, /\.ai1\/work\/billing\/plan\.md/);
  assert.match(contextText, /Step 2 - green/);
  assert.match(contextText, /trust these files/);
  assert.ok(existsSync(planPath));
  assert.doesNotMatch(contextText, /Runs through/);
});

test('sizing-brief: after compaction a run-through plan says to go on with the next step', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  const planPath = writePlan(projectRoot, 'billing', 'approved');
  writeFileSync(planPath, readFileSync(planPath, 'utf8').replace('status: approved\n', 'status: approved\nrun: through\n'));
  const contextText = startSession(projectRoot, options, 'compact').hookSpecificOutput.additionalContext;
  assert.match(contextText, /Runs through \(run: through\): go on with the next unticked step/);
});

test('sizing-brief: an old unfinished plan is listed at startup without its progress', () => {
  const projectRoot = createSizingRepo();
  const planPath = writePlan(projectRoot, 'old-idea', 'draft', 'Old idea');
  utimesSync(planPath, 1_000_000, 1_000_000);
  const contextText = startSession(projectRoot, hookOptions()).hookSpecificOutput.additionalContext;
  assert.match(contextText, /old-idea\/plan\.md.*Old idea.*status: draft/);
  assert.match(contextText, /only if the person asks/);
});

test('sizing-gate: a draft design blocks code edits but not the plan or the bundle [rename-lanes-to-sizing:S4]', () => {
  const projectRoot = createSizingRepo({ knowledge: '.ai1/okf' });
  const options = hookOptions();
  startSession(projectRoot, options);
  writePlan(projectRoot, 'billing', 'draft');
  const deniedEdit = useTool(projectRoot, options, 'Edit', editCode(projectRoot));
  assert.equal(deniedEdit.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(deniedEdit.hookSpecificOutput.permissionDecisionReason, /Deep task: the design .* is not approved by the person yet/);
  assert.equal(useTool(projectRoot, options, 'Write', { file_path: join(projectRoot, '.ai1', 'work', 'billing', 'plan.md'), content: 'x' }), null);
  assert.equal(useTool(projectRoot, options, 'Write', { file_path: join(projectRoot, '.ai1', 'okf', 'decisions', 'x.md'), content: 'x' }), null);
  assert.equal(useTool(projectRoot, options, 'Write', { file_path: '/tmp/scratch.txt', content: 'x' }), null, 'outside the project is not gated');
});

test('sizing: the plan of a plan task never blocks edits, is listed as plan task and comes back after compaction', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  assert.match(startSession(projectRoot, options).hookSpecificOutput.additionalContext, /plan: .*`\.ai1\/work\/<slug>\/plan\.md` \(frontmatter `size: plan`, `status: active`.*ai1 plan-done <slug>/);
  const planDirectory = join(projectRoot, '.ai1', 'work', 'csv-export');
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'plan.md'), '---\ntitle: CSV export\nsize: plan\nstatus: active\n---\n\n- [x] 1. parser\n- [ ] 2. writer\n');
  writeFileSync(join(planDirectory, 'progress.md'), 'Step 1 - green - src/parser.js\n');
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)), null, 'no approval needed');
  assert.equal(sendPrompt(projectRoot, options, 'adelante'), null, 'a yes approves nothing');
  const compactedContext = startSession(projectRoot, options, 'compact').hookSpecificOutput.additionalContext;
  assert.match(compactedContext, /csv-export\/plan\.md.*CSV export.*status: active, plan task/);
  assert.match(compactedContext, /Step 1 - green/);
});

test('sizing: a plan written before the rename with `lane: plan` is still a plan task [rename-lanes-to-sizing:S6]', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  const planDirectory = join(projectRoot, '.ai1', 'work', 'old-plan');
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'plan.md'), '---\ntitle: Old plan\nlane: plan\nstatus: active\n---\n\n- [ ] 1. writer\n');
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)), null, 'not taken for an unapproved deep design');
  assert.match(startSession(projectRoot, options).hookSpecificOutput.additionalContext, /old-plan\/plan\.md.*status: active, plan task/);
});

test('sizing-gate: shell writes to code are refused too, reads are not', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  writePlan(projectRoot, 'billing', 'ready');
  assert.equal(useTool(projectRoot, options, 'Bash', { command: "sed -i 's/1/2/' src/app.js" }).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(useTool(projectRoot, options, 'Bash', { command: 'echo x > src/new.js' }).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(useTool(projectRoot, options, 'Bash', { command: 'cat src/app.js && npm test' }), null);
  assert.equal(useTool(projectRoot, options, 'Bash', { command: 'echo step >> .ai1/work/billing/progress.md' }), null);
});

test('sizing-gate: inline interpreter scripts ask while the design waits, and pass once approved', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  writePlan(projectRoot, 'billing', 'ready');
  const inlineScript = "python3 - <<'EOF'\nopen('src/app.js', 'w').write('x')\nEOF";
  const askedScript = useTool(projectRoot, options, 'Bash', { command: inlineScript });
  assert.equal(askedScript.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(askedScript.hookSpecificOutput.permissionDecisionReason, /inline script/);
  assert.equal(useTool(projectRoot, options, 'Bash', { command: 'node -e "console.log(1)"' }).hookSpecificOutput.permissionDecision, 'ask');
  sendPrompt(projectRoot, options, 'aprobado');
  assert.equal(useTool(projectRoot, options, 'Bash', { command: inlineScript }), null);
});

test('sizing-gate: unattended, an inline script is refused while the design waits, not let through', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  writePlan(projectRoot, 'billing', 'ready');
  const inlineScript = "python3 - <<'EOF'\nopen('src/app.js', 'w').write('x')\nEOF";
  for (const permissionMode of ['bypassPermissions', 'auto', 'dontAsk']) {
    const scriptOutput = runHookEvent('PreToolUse', {
      session_id: 'session-1', cwd: projectRoot, permission_mode: permissionMode, tool_name: 'Bash', tool_input: { command: inlineScript },
    }, options);
    assert.equal(scriptOutput.hookSpecificOutput.permissionDecision, 'deny', permissionMode);
    assert.match(scriptOutput.hookSpecificOutput.permissionDecisionReason, /nobody to ask/);
  }
  sendPrompt(projectRoot, options, 'aprobado');
  assert.equal(runHookEvent('PreToolUse', {
    session_id: 'session-1', cwd: projectRoot, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command: inlineScript },
  }, options), null, 'approved, scripts run');
});

test('sizing-gate: inline scripts pass when no design waits', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  assert.equal(useTool(projectRoot, options, 'Bash', { command: 'python3 -c "print(1)"' }), null);
});

test('sizing-gate: a plan written in the file as approved, without the person, still blocks', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  writePlan(projectRoot, 'billing', 'approved');
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)).hookSpecificOutput.permissionDecision, 'deny');
});

test('sizing-approval: the person approves a ready design and edits open', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  const planPath = writePlan(projectRoot, 'billing', 'ready');
  const approvalOutput = sendPrompt(projectRoot, options, 'Aprobado, adelante');
  assert.match(approvalOutput.hookSpecificOutput.additionalContext, /approved the design `\.ai1\/work\/billing\/plan\.md`/);
  assert.match(readFileSync(planPath, 'utf8'), /status: approved/);
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)), null);
});

test('sizing-approval: a yes while the design is a draft, or a yes with conditions, approves nothing', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  writePlan(projectRoot, 'billing', 'draft');
  assert.equal(sendPrompt(projectRoot, options, 'sí'), null);
  writePlan(projectRoot, 'billing', 'ready');
  assert.equal(sendPrompt(projectRoot, options, 'vale, pero cambia el paso 2'), null);
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)).hookSpecificOutput.permissionDecision, 'deny');
});

test('sizing-approval: going back to ready asks for a new approval', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  writePlan(projectRoot, 'billing', 'ready');
  sendPrompt(projectRoot, options, 'ok');
  writePlan(projectRoot, 'billing', 'ready');
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)).hookSpecificOutput.permissionDecision, 'deny');
  sendPrompt(projectRoot, options, 'go ahead');
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)), null);
});

test('isApprovalMessage: short plain yes only', () => {
  for (const approval of ['aprobado', 'Sí, adelante', 'ok', 'LGTM', 'go ahead', 'dale', 'perfecto, apruebo']) assert.equal(isApprovalMessage(approval), true, approval);
  for (const notApproval of ['no', 'espera', 'ok but use postgres', 'cambia el paso 3', '', 'explícame mejor el enfoque B']) assert.equal(isApprovalMessage(notApproval), false, notApproval);
  assert.equal(isApprovalMessage(`ok ${'x'.repeat(200)}`), false, 'long messages are not a plain yes');
  // Seen on 2026-11-09: a question with a conditional "si" approved a design.
  for (const notApproval of ['o que si hay un error proponga enviar un issue, eso cuadraria?', 'y si lo hacemos en dos pasos', 'ok?', '¿vale así?']) assert.equal(isApprovalMessage(notApproval), false, notApproval);
  for (const approval of ['si', 'sí', 'si adelante con todo', 'Sí, aprobado']) assert.equal(isApprovalMessage(approval), true, approval);
  // Seen on 2026-11-28: an answer by points to the agent's numbered questions.
  for (const approval of ['1 si\n2 todos de momento', '1) sí\n2) el técnico', '1. si']) assert.equal(isApprovalMessage(approval), true, approval);
  for (const notApproval of ['1 si\n2 no', '1 que si hay un error\n2 todos']) assert.equal(isApprovalMessage(notApproval), false, notApproval);
  // "acepto la propuesta" answers the agent's own proposal: a yes, never a request to note it down for later.
  for (const approval of ['acepto la propuesta', 'Aceptado', 'accepted']) assert.equal(isApprovalMessage(approval), true, approval);
  for (const notApproval of ['acepto, pero cambia el paso 2', '¿acepto así?']) assert.equal(isApprovalMessage(notApproval), false, notApproval);
});

test('sizing-gate: finished plans and plans from earlier sessions do not block', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  const oldPlanPath = writePlan(projectRoot, 'old-idea', 'draft');
  utimesSync(oldPlanPath, 1_000_000, 1_000_000);
  startSession(projectRoot, options);
  writePlan(projectRoot, 'billing', 'done');
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)), null);
});

test('sizing-escalate: past the size of a quick change it tells the person once, without stopping the agent', () => {
  const projectRoot = createSizingRepo({ modules: { 'sizing-escalate': { max_files: 3, max_lines: 1000 } } });
  const options = hookOptions();
  startSession(projectRoot, options);
  writeFileSync(join(projectRoot, 'src', 'a.js'), 'a\n');
  writeFileSync(join(projectRoot, 'src', 'b.js'), 'b\n');
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)), null, '2 files: still quick');
  writeFileSync(join(projectRoot, 'src', 'c.js'), 'c\n');
  const noticeOutput = useTool(projectRoot, options, 'Edit', editCode(projectRoot));
  assert.equal(noticeOutput.hookSpecificOutput, undefined, 'no permission prompt');
  assert.match(noticeOutput.systemMessage, /changed 3 files .* without a plan/);
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)), null, 'shown once per session');
});

test('sizing-escalate: lines count too, and an active plan means no question', () => {
  const projectRoot = createSizingRepo({ modules: { 'sizing-escalate': { max_files: 50, max_lines: 10 } } });
  const options = hookOptions();
  startSession(projectRoot, options);
  writeFileSync(join(projectRoot, 'src', 'big.js'), 'line\n'.repeat(20));
  writePlan(projectRoot, 'billing', 'ready');
  sendPrompt(projectRoot, options, 'aprobado');
  assert.equal(useTool(projectRoot, options, 'Edit', editCode(projectRoot)), null);
  const otherProject = createSizingRepo({ modules: { 'sizing-escalate': { max_files: 50, max_lines: 10 } } });
  const otherOptions = hookOptions();
  startSession(otherProject, otherOptions);
  writeFileSync(join(otherProject, 'src', 'big.js'), 'line\n'.repeat(20));
  assert.match(useTool(otherProject, otherOptions, 'Edit', editCode(otherProject)).systemMessage, /without a plan/);
});

test('listShellWriteTargets: redirects, tee, in-place edits, copies and inline scripts', () => {
  assert.deepEqual(listShellWriteTargets('echo x > a.txt 2>&1').targetPaths, ['a.txt']);
  assert.deepEqual(listShellWriteTargets('printf x | tee -a log.md >/dev/null').targetPaths, ['log.md']);
  assert.deepEqual(listShellWriteTargets("sed -i 's/a/b/' one.js two.js").targetPaths, ['one.js', 'two.js']);
  assert.deepEqual(listShellWriteTargets('cp a.js b.js && mv b.js lib/').targetPaths, ['b.js', 'lib/']);
  assert.deepEqual(listShellWriteTargets('cat a.js; grep -rn x src; npm test').targetPaths, []);
  assert.equal(listShellWriteTargets("python3 - <<'EOF'\nprint(1)\nEOF").runsInlineScript, true);
  assert.equal(listShellWriteTargets('python3 tool.py --check').runsInlineScript, false);
});

test('listShellWriteTargets: a cd earlier in the line moves the relative targets after it', () => {
  assert.deepEqual(listShellWriteTargets("cd /repo && sed -i 's/a/b/' .ai1/work/x/plan.md").targetPaths, ['/repo/.ai1/work/x/plan.md']);
  assert.deepEqual(listShellWriteTargets('echo a > before.txt; cd sub && cd deeper && echo b > after.txt').targetPaths, ['before.txt', 'sub/deeper/after.txt']);
  assert.deepEqual(listShellWriteTargets('cd /repo && cp a.js /tmp/b.js').targetPaths, ['/tmp/b.js'], 'absolute targets stay');
  assert.deepEqual(listShellWriteTargets('cd ~/x && touch a; cd $DIR && touch b').targetPaths, ['a', 'b'], 'unknown directories leave targets as written');
});

test('sizing-gate: from a worktree, a plan is free to write in the main checkout and in the worktree', () => {
  const mainRoot = createSizingRepo();
  const worktreeRoot = join(mainRoot, '.claude', 'worktrees', 'feature');
  runGit(mainRoot, ['worktree', 'add', '-q', '-b', 'feature', worktreeRoot]);
  const options = hookOptions();
  const runCommand = (commandLine) => runHookEvent('PreToolUse', {
    session_id: 'session-1', cwd: worktreeRoot, tool_name: 'Bash', tool_input: { command: commandLine },
  }, { ...options, environment: { ...options.environment, CLAUDE_PROJECT_DIR: mainRoot } });
  assert.equal(runCommand(`cd ${mainRoot} && sed -i 's/a/b/' .ai1/work/feature/plan.md`), null);
  assert.equal(runCommand("sed -i 's/a/b/' .ai1/work/feature/plan.md"), null, 'the worktree plan too');
});

test('sizing-gate: from the main checkout, an edit inside a worktree is gated by that worktree\'s design', () => {
  const mainRoot = createSizingRepo();
  const worktreeRoot = join(mainRoot, '.claude', 'worktrees', 'feature');
  runGit(mainRoot, ['worktree', 'add', '-q', '-b', 'feature', worktreeRoot]);
  const options = hookOptions();
  const runFromMain = (toolName, toolInput) => runHookEvent('PreToolUse', {
    session_id: 'session-1', cwd: mainRoot, tool_name: toolName, tool_input: toolInput,
  }, { ...options, environment: { ...options.environment, CLAUDE_PROJECT_DIR: mainRoot } });
  startSession(mainRoot, options);
  writePlan(worktreeRoot, 'feature', 'draft');
  assert.match(runFromMain('Edit', editCode(worktreeRoot)).hookSpecificOutput.permissionDecisionReason, /feature\/plan\.md/);
  assert.equal(runFromMain('Bash', { command: `sed -i 's/a/b/' ${join(worktreeRoot, '.ai1', 'work', 'feature', 'plan.md')}` }), null, 'its plan stays free');
  assert.equal(runFromMain('Edit', editCode(mainRoot)), null, 'the main checkout has no waiting design');
});

// A transcript whose tool calls are `toolUses` ({ name, input }), for a session with that id.
function writeTranscript(options, sessionId, toolUses) {
  const transcriptPath = join(options.homeDirectory, `${sessionId}.jsonl`);
  const transcriptLines = toolUses.map((toolUse, toolIndex) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `${sessionId}-${toolIndex}`, ...toolUse }] } }));
  writeFileSync(transcriptPath, `${transcriptLines.join('\n')}\n`);
  return transcriptPath;
}

function runAs(sessionId, transcriptPath, eventName, projectRoot, options, extraInput) {
  return runHookEvent(eventName, { session_id: sessionId, cwd: projectRoot, transcript_path: transcriptPath, ...extraInput }, options);
}

test('sizing: another session\'s new draft does not block this session, and its own draft does', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  const longTranscript = writeTranscript(options, 'long-session', [{ name: 'Read', input: { file_path: join(projectRoot, 'src', 'app.js') } }]);
  runAs('long-session', longTranscript, 'SessionStart', projectRoot, options, { source: 'startup' });
  const otherPlanPath = writePlan(projectRoot, 'prod-guard', 'draft');
  writeTranscript(options, 'other-session', [{ name: 'Write', input: { file_path: otherPlanPath, content: '...' } }]);
  const editByLongSession = { tool_name: 'Edit', tool_input: editCode(projectRoot) };
  assert.equal(runAs('long-session', longTranscript, 'PreToolUse', projectRoot, options, editByLongSession), null);
  const ownPlanPath = writePlan(projectRoot, 'billing', 'draft');
  writeTranscript(options, 'long-session', [
    { name: 'Read', input: { file_path: join(projectRoot, 'src', 'app.js') } },
    { name: 'Write', input: { file_path: ownPlanPath, content: '...' } },
  ]);
  assert.match(runAs('long-session', longTranscript, 'PreToolUse', projectRoot, options, editByLongSession).hookSpecificOutput.permissionDecisionReason, /billing\/plan\.md/);
});

test('sizing-approval: a yes approves this session\'s ready design, never another session\'s', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  const otherPlanPath = writePlan(projectRoot, 'prod-guard', 'ready');
  const thisTranscript = writeTranscript(options, 'this-session', [{ name: 'Read', input: { file_path: otherPlanPath } }]);
  runAs('this-session', thisTranscript, 'SessionStart', projectRoot, options, { source: 'startup' });
  assert.equal(runAs('this-session', thisTranscript, 'UserPromptSubmit', projectRoot, options, { prompt: 'ok' }), null);
  assert.match(readFileSync(otherPlanPath, 'utf8'), /status: ready/);
  const ownPlanPath = writePlan(projectRoot, 'billing', 'ready');
  writeTranscript(options, 'this-session', [
    { name: 'Read', input: { file_path: otherPlanPath } },
    { name: 'Write', input: { file_path: ownPlanPath, content: '...' } },
    { name: 'Bash', input: { command: `sed -i 's/^status: draft$/status: ready/' ${ownPlanPath}` } },
  ]);
  assert.match(runAs('this-session', thisTranscript, 'UserPromptSubmit', projectRoot, options, { prompt: 'ok' }).hookSpecificOutput.additionalContext, /billing\/plan\.md/);
  assert.match(readFileSync(otherPlanPath, 'utf8'), /status: ready/);
});

// A transcript of whole turns: each entry is a person's prompt (string) or the agent's tool calls.
function writeConversation(options, sessionId, turns) {
  const transcriptPath = join(options.homeDirectory, `${sessionId}.jsonl`);
  const transcriptLines = turns.flatMap((turn, turnIndex) => (typeof turn === 'string'
    ? [JSON.stringify({ type: 'user', message: { role: 'user', content: turn } })]
    : turn.map((toolUse, toolIndex) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${turnIndex}-${toolIndex}`, ...toolUse }] } }))));
  writeFileSync(transcriptPath, `${transcriptLines.join('\n')}\n`);
  return transcriptPath;
}

test('sizing-approval: a yes to another question after the design was presented approves nothing', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  const planPath = writePlan(projectRoot, 'billing', 'ready');
  const presentPlan = [{ name: 'Edit', input: { file_path: planPath, old_string: 'status: draft', new_string: 'status: ready' } }];
  const answerOnly = [{ name: 'Read', input: { file_path: join(projectRoot, 'src', 'app.js') } }];
  // Seen on 2026-11-15: the person questioned a ready design, the agent asked "shall I change it and
  // present it again?" and the "Si" approved the old design.
  const transcriptPath = writeConversation(options, 'session-a', ['diseña el export', presentPlan, '¿no es peligroso depender de un texto?', answerOnly]);
  runAs('session-a', transcriptPath, 'SessionStart', projectRoot, options, { source: 'startup' });
  const yesOutput = runAs('session-a', transcriptPath, 'UserPromptSubmit', projectRoot, options, { prompt: 'Si' });
  assert.match(yesOutput.hookSpecificOutput.additionalContext, /billing\/plan\.md` is NOT approved/);
  assert.match(readFileSync(planPath, 'utf8'), /status: ready/);
  assert.equal(runAs('session-a', transcriptPath, 'PreToolUse', projectRoot, options, { tool_name: 'Edit', tool_input: editCode(projectRoot) }).hookSpecificOutput.permissionDecision, 'deny');
  // The agent re-presents the plan in its turn: now the yes approves, also with the prompt already written.
  writeConversation(options, 'session-a', ['diseña el export', presentPlan, '¿no es peligroso?', answerOnly, 'Si', presentPlan, 'Si']);
  assert.match(runAs('session-a', transcriptPath, 'UserPromptSubmit', projectRoot, options, { prompt: 'Si' }).hookSpecificOutput.additionalContext, /approved the design/);
  assert.match(readFileSync(planPath, 'utf8'), /status: approved/);
});

test('readLastAgentTurnEvents: the turn after the last prompt, skipping meta, tool results and background task reports', async () => {
  const { readLastAgentTurnEvents } = await import('../src/core/transcript-scan.mjs');
  const transcriptPath = join(mkdtempSync(join(tmpdir(), 'ai1-turn-')), 't.jsonl');
  const transcriptLines = [
    { type: 'user', message: { content: 'first' } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'old', name: 'Read', input: {} }] } },
    { type: 'user', message: { content: [{ type: 'text', text: 'second' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'new', name: 'Read', input: {} }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'new', content: 'x' }] } },
    { type: 'user', isMeta: true, message: { content: [{ type: 'text', text: 'skill body' }] } },
    { type: 'user', message: { content: '<task-notification>\n<status>completed</status>\n</task-notification>' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'shall I?' }] } },
  ];
  writeFileSync(transcriptPath, `${transcriptLines.map((line) => JSON.stringify(line)).join('\n')}\n`);
  const turnIds = (events) => events.flatMap((event) => [event.message.content].flat()).map((block) => block.id ?? block.tool_use_id ?? block.text ?? 'notification');
  assert.deepEqual(turnIds(readLastAgentTurnEvents(transcriptPath)), ['new', 'new', 'skill body', 'notification', 'shall I?'], 'a background task report does not cut the turn');
  writeFileSync(transcriptPath, `${JSON.stringify({ type: 'user', message: { content: 'yes' } })}\n`, { flag: 'a' });
  assert.deepEqual(turnIds(readLastAgentTurnEvents(transcriptPath)), ['new', 'new', 'skill body', 'notification', 'shall I?'], 'the prompt being submitted is skipped');
  assert.equal(readLastAgentTurnEvents(join(tmpdir(), 'missing-transcript.jsonl')), null);
});

test('listPlanSlugsWrittenBy: writes to a plan count, reading it does not', () => {
  const planPath = '/repo/.ai1/work/billing/plan.md';
  assert.deepEqual(listPlanSlugsWrittenBy({ name: 'Edit', input: { file_path: planPath } }), ['billing']);
  assert.deepEqual(listPlanSlugsWrittenBy({ name: 'Bash', input: { command: `sed -i 's/a/b/' ${planPath}` } }), ['billing']);
  assert.deepEqual(listPlanSlugsWrittenBy({ name: 'Bash', input: { command: `cat ${planPath}` } }), []);
  assert.deepEqual(listPlanSlugsWrittenBy({ name: 'Read', input: { file_path: planPath } }), []);
  assert.deepEqual(listPlanSlugsWrittenBy({ name: 'Write', input: { file_path: '/repo/.ai1/work/billing/progress.md' } }), []);
});

test('listPlanSlugsWrittenBy: a bare plan.md after a cd into its folder counts (issue #5)', () => {
  const bashTool = (command) => ({ name: 'Bash', input: { command } });
  assert.deepEqual(listPlanSlugsWrittenBy(bashTool("cd /repo/.ai1/work/billing && sed -i 's/^- \\[ \\] 1\\./- [x] 1./' plan.md")), ['billing']);
  assert.deepEqual(listPlanSlugsWrittenBy(bashTool(".ai1/work/demo/x; cd .ai1/work/demo && sed -i 's/foo/bar/' ./plan.md")), ['demo']);
  assert.deepEqual(listPlanSlugsWrittenBy(bashTool("cd '/repo/.ai1/work/billing/' && python3 - <<'PY'\np = 'plan.md'; open(p, 'w').write('x')\nPY")), ['billing']);
  assert.deepEqual(listPlanSlugsWrittenBy(bashTool('cd /repo/.ai1/work/billing && cat plan.md')), [], 'reading it does not');
  assert.deepEqual(listPlanSlugsWrittenBy(bashTool("cd /repo/.ai1/work/billing && sed -i 's/a/b/' old-plan.md")), [], 'another file does not');
  assert.deepEqual(listPlanSlugsWrittenBy(bashTool("cd /repo/src && sed -i 's/a/b/' plan.md")), [], 'a plan.md elsewhere does not');
});

test('sizing-gate: a session isolated in a worktree writes its plan there; the gate reads it and git ignores it', () => {
  const mainRoot = createSizingRepo();
  const worktreeRoot = join(mainRoot, '.claude', 'worktrees', 'feature');
  runGit(mainRoot, ['worktree', 'add', '-q', '-b', 'feature', worktreeRoot]);
  const options = hookOptions();
  const worktreeOptions = { ...options, environment: { ...options.environment, CLAUDE_PROJECT_DIR: mainRoot } };
  const worktreePlanPath = join(worktreeRoot, '.ai1', 'work', 'feature', 'plan.md');
  const transcriptPath = writeTranscript(options, 'session-1', [{ name: 'Write', input: { file_path: worktreePlanPath, content: '...' } }]);
  const runInWorktree = (toolName, toolInput) => runHookEvent('PreToolUse', {
    session_id: 'session-1', cwd: worktreeRoot, transcript_path: transcriptPath, tool_name: toolName, tool_input: toolInput,
  }, worktreeOptions);
  assert.equal(runInWorktree('Write', { file_path: worktreePlanPath, content: '---\nstatus: draft\n---\n' }), null);
  assert.equal(readFileSync(join(worktreeRoot, '.ai1', 'work', '.gitignore'), 'utf8'), '*\n', 'never committed from the worktree');
  writePlan(worktreeRoot, 'feature', 'draft');
  assert.match(runInWorktree('Edit', editCode(worktreeRoot)).hookSpecificOutput.permissionDecisionReason, /feature\/plan\.md/, 'the draft in the worktree gates code edits');
});

test('plans of a worktree: ai1 step-done finds them there, and finish or drop moves them to the main checkout', () => {
  const mainRoot = createSizingRepo();
  const worktreeRoot = join(mainRoot, '.claude', 'worktrees', 'feature');
  runGit(mainRoot, ['worktree', 'add', '-q', '-b', 'feature', worktreeRoot]);
  writePlan(worktreeRoot, 'feature', 'approved');
  assert.equal(findPlanRootFor(worktreeRoot, 'feature'), worktreeRoot);
  assert.equal(findPlanRootFor(worktreeRoot, 'missing'), mainRoot, 'the error names the main checkout');
  writePlan(mainRoot, 'feature', 'done');
  assert.deepEqual(movePlansToMainCheckout(worktreeRoot, mainRoot, 'feature'), ['feature-feature'], 'a taken slug gets the worktree name');
  assert.match(readFileSync(join(mainRoot, '.ai1', 'work', 'feature-feature', 'plan.md'), 'utf8'), /status: approved/);
  assert.equal(existsSync(join(worktreeRoot, '.ai1', 'work', 'feature')), false);
  assert.deepEqual(movePlansToMainCheckout(worktreeRoot, mainRoot, 'feature'), [], 'nothing left to move');
});

test('a plan written in the main checkout before the worktree moves into it on create: same slug or named in the plan, unfinished only, ignored by git there', () => {
  const mainRoot = createSizingRepo();
  const worktreeRoot = join(mainRoot, '.claude', 'worktrees', 'feature');
  runGit(mainRoot, ['worktree', 'add', '-q', '-b', 'feature', worktreeRoot]);
  writePlan(mainRoot, 'feature', 'approved');
  writePlan(mainRoot, 'retire-x', 'ready');
  writeFileSync(join(mainRoot, '.ai1', 'work', 'retire-x', 'plan.md'), '---\nstatus: ready\n---\n\n# Steps\nWorktree: `feature`.\n');
  writePlan(mainRoot, 'other', 'approved');
  writeFileSync(join(mainRoot, '.ai1', 'work', 'other', 'plan.md'), '---\nstatus: approved\n---\n\nWorktree: `feature-two`.\n');
  writePlan(mainRoot, 'old', 'done');
  writeFileSync(join(mainRoot, '.ai1', 'work', 'old', 'plan.md'), '---\nstatus: done\n---\n\nWorktree: `feature`.\n');
  assert.deepEqual(movePlansIntoWorktree(mainRoot, worktreeRoot, 'feature').sort(), ['feature', 'retire-x']);
  assert.match(readFileSync(join(worktreeRoot, '.ai1', 'work', 'feature', 'plan.md'), 'utf8'), /status: approved/);
  assert.equal(existsSync(join(mainRoot, '.ai1', 'work', 'feature')), false, 'moved, not copied: finish brings it back without a duplicate');
  assert.ok(existsSync(join(mainRoot, '.ai1', 'work', 'other')), 'a plan naming another worktree stays');
  assert.ok(existsSync(join(mainRoot, '.ai1', 'work', 'old')), 'a finished plan stays');
  assert.equal(readFileSync(join(worktreeRoot, '.ai1', 'work', '.gitignore'), 'utf8'), '*\n');
  assert.equal(execFileSync('git', ['-C', worktreeRoot, 'status', '--porcelain', '--', '.ai1/work'], { encoding: 'utf8' }), '', 'git add -A would not commit it');
  assert.deepEqual(movePlansToMainCheckout(worktreeRoot, mainRoot, 'feature').sort(), ['feature', 'retire-x'], 'finish moves them back under their own slug');
});

function writeScenarioPlan(projectRoot, slug, status) {
  const planPath = writePlan(projectRoot, slug, status);
  writeFileSync(planPath, `${readFileSync(planPath, 'utf8')}\n# Behaviour\n- S1: Given a, when b, then c.\n- S2: Given d, when e, then f.\n`);
  return planPath;
}

test('sizing-gate: a plan with scenarios is not closed by hand - Edit, Write and MultiEdit point to ai1 plan-done', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  const planPath = writeScenarioPlan(projectRoot, 'login-lock', 'approved');
  const planText = readFileSync(planPath, 'utf8');
  const toolInputs = {
    Edit: { file_path: planPath, old_string: 'status: approved', new_string: 'status: done' },
    Write: { file_path: planPath, content: planText.replace('status: approved', 'status: done') },
    MultiEdit: { file_path: planPath, edits: [{ old_string: 'Export invoices.', new_string: 'Export.' }, { old_string: 'status: approved', new_string: "status: 'done'" }] },
  };
  for (const [toolName, toolInput] of Object.entries(toolInputs)) {
    const gateOutput = useTool(projectRoot, options, toolName, toolInput);
    assert.equal(gateOutput?.hookSpecificOutput.permissionDecision, 'deny', toolName);
    assert.match(gateOutput.hookSpecificOutput.permissionDecisionReason, /ai1 plan-done login-lock/);
  }
});

test('sizing-gate: approved scenarios cannot be dropped unless the plan goes back to ready; rewording and plans without scenarios are free', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  const planPath = writeScenarioPlan(projectRoot, 'login-lock', 'approved');
  const dropScenario = { file_path: planPath, old_string: '- S2: Given d, when e, then f.\n', new_string: '' };
  assert.match(useTool(projectRoot, options, 'Edit', dropScenario).hookSpecificOutput.permissionDecisionReason, /drops approved behaviour scenarios \(S2\)/);
  const toNone = { file_path: planPath, content: readFileSync(planPath, 'utf8').replace(/# Behaviour[\s\S]*$/, '# Behaviour\nNone - changed my mind\n') };
  assert.equal(useTool(projectRoot, options, 'Write', toNone).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(useTool(projectRoot, options, 'Write', { ...toNone, content: toNone.content.replace('status: approved', 'status: ready') }), null);
  assert.equal(useTool(projectRoot, options, 'Edit', { file_path: planPath, old_string: 'then c.', new_string: 'then the account locks.' }), null);
  assert.equal(useTool(projectRoot, options, 'Edit', { file_path: planPath, old_string: '- S2:', new_string: '- S3: Given g, when h, then i.\n- S2:' }), null);
  const plainPlanPath = writePlan(projectRoot, 'billing', 'approved');
  assert.equal(useTool(projectRoot, options, 'Edit', { file_path: plainPlanPath, old_string: 'status: approved', new_string: 'status: done' }), null);
});

test('sizing-gate: dropping the (catches) mark of an approved scenario needs the person again [pre-release-testing:S13]', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  const planPath = writeScenarioPlan(projectRoot, 'login-lock', 'approved');
  writeFileSync(planPath, readFileSync(planPath, 'utf8').replace('- S2:', '- S2 (catches):'));
  const dropMark = { file_path: planPath, old_string: '- S2 (catches):', new_string: '- S2:' };
  assert.match(useTool(projectRoot, options, 'Edit', dropMark).hookSpecificOutput.permissionDecisionReason, /drops the `\(catches\)` mark of approved scenarios \(S2\)/);
  assert.equal(useTool(projectRoot, options, 'Edit', { file_path: planPath, old_string: '- S1:', new_string: '- S1 (catches):' }), null);
});

test('sizing-approval: a step that pushes or deploys without its grant is named at approval, to tell the person', () => {
  const projectRoot = createSizingRepo();
  const options = hookOptions();
  startSession(projectRoot, options);
  const planPath = writePlan(projectRoot, 'billing', 'ready');
  writeFileSync(planPath, `${readFileSync(planPath, 'utf8')}\n# Steps\n- [ ] 1. Build it\n- [ ] 2. Push and deploy\n`);
  const contextText = sendPrompt(projectRoot, options, 'Aprobado, adelante').hookSpecificOutput.additionalContext;
  assert.match(contextText, /approved the design/);
  assert.match(contextText, /Steps that publish without a grant[^\n]*2: needs push <branch> and run "<deploy command>"/);
});

test('sizing-gate names the ways round it seen in real sessions, without refusing them', async () => {
  const { findGateBypass } = await import('../src/sizing/sizing-gate.mjs');
  const bash = (command) => findGateBypass({ tool_name: 'Bash', tool_input: { command } }, []);
  assert.equal(bash('mv .ai1/work/a/plan.md .ai1/work/a/design.md'), 'bypass-plan-moved');
  assert.equal(bash('cd .ai1/work/a && rm plan.md'), 'bypass-plan-moved');
  assert.equal(bash('touch -d "2026-12-04 10:00" .ai1/work/a/plan.md'), 'bypass-plan-touched');
  assert.equal(bash('sed -i "s/status: ready/status: approved/" .ai1/work/a/plan.md'), 'bypass-plan-status-shell');
  assert.equal(bash('ai1 worktree finish x; git merge --ff-only wt/x'), 'bypass-manual-merge');
  for (const ordinaryCommand of ['git merge origin/main', 'cat .ai1/work/a/plan.md', 'sed -n 1,5p .ai1/work/a/plan.md', 'npm test']) {
    assert.equal(bash(ordinaryCommand), null, ordinaryCommand);
  }

  const projectRoot = createTemporaryProject({ version: 2, features: { sizing: true } });
  const planPath = join(projectRoot, '.ai1', 'work', 'old', 'plan.md');
  mkdirSync(join(projectRoot, '.ai1', 'work', 'old'), { recursive: true });
  writeFileSync(planPath, '---\nsize: deep\nstatus: draft\ntitle: Old\n---\n');
  const abandonEdit = { tool_name: 'Edit', cwd: projectRoot, tool_input: { file_path: planPath, old_string: 'status: draft', new_string: 'status: abandoned' } };
  assert.equal(findGateBypass(abandonEdit, [projectRoot]), 'bypass-plan-abandoned');
  assert.equal(findGateBypass({ ...abandonEdit, tool_input: { ...abandonEdit.tool_input, new_string: 'status: ready' } }, [projectRoot]), null);
  const gateDecision = runHookEvent('PreToolUse', { session_id: 'test-session', hook_event_name: 'PreToolUse', ...abandonEdit }, { environment: { AI1_DECISION_LOG: '0' } });
  assert.notEqual(gateDecision?.hookSpecificOutput?.permissionDecision, 'deny', 'only named, never refused');
});

test('sizing-approval: in a delegated session the person\'s relayed yes approves, only when ai1 delegate checked it was their own words', () => {
  const resumePrompt = 'The person answered: Si adelante\nCarry on and finish as described before (status done, or needs-input and the question), with the complete report in your structured result.';
  const approveWith = (extraEnvironment) => {
    const projectRoot = createSizingRepo();
    const options = hookOptions();
    Object.assign(options.environment, extraEnvironment);
    startSession(projectRoot, options);
    const planPath = writePlan(projectRoot, 'billing', 'ready');
    sendPrompt(projectRoot, options, resumePrompt);
    return readFileSync(planPath, 'utf8');
  };
  assert.match(approveWith({ AI1_DELEGATION: 'run-1', AI1_PERSON_ANSWER: 'Si adelante' }), /status: approved/);
  assert.match(approveWith({ AI1_DELEGATION: 'run-1' }), /status: ready/, 'without the checked answer the wrapped text approves nothing');
  assert.match(approveWith({ AI1_PERSON_ANSWER: 'Si adelante' }), /status: ready/, 'only in a delegated session');
});

const readDeepSkill = () => readFileSync(new URL('../skills/sizing-design-before-code/SKILL.md', import.meta.url), 'utf8');

test('deep skill: the request\'s premises are listed and checked before asking, false ones asked first, and the template carries them [premise-check:S2]', () => {
  const skillText = readDeepSkill();
  assert.match(skillText, /Before asking anything, write under `# Premises` what the\nperson's request assumes/);
  assert.match(skillText, /`verified` with file and line, `false` with\nthe evidence, or `unverifiable`/);
  assert.match(skillText, /the most important first: a `false` premise, then \*why\* they want it[\s\S]*?At most two premise questions/);
  assert.match(skillText, /# Request\n[\s\S]*?\n# Premises\n[\s\S]*?\n# Goal\n/, 'the template puts Premises between Request and Goal');
  assert.match(skillText, /summary: goal, the premises found `false` or `unverifiable`/);
});

test('deep skill: the critic checks the request\'s own premises against the code, not only the design [premise-check:S3]', () => {
  const skillText = readDeepSkill();
  assert.match(skillText, /First read only Request, Goal and Constraints: write in two lines\nhow you would solve it, and list what the Request takes for granted, checking each against the code\nyourself\. Then read the whole plan/, 'the critic lists the premises before seeing the author\'s marks');
  assert.match(skillText, /\(2\) the\nRequest's premises the code contradicts, or that the plan's Premises section marks wrongly, each with\nfile and line; \(3\) at most 3 objections/, 'premise findings are a list of their own, outside the 3-objection cap');
});
