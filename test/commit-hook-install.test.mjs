import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CHECKER_RELATIVE_PATH, describeCommitHook, installCommitHook, readCheckerState, readOutdatedCheckerNotice } from '../src/rules/commit-hook.mjs';
import commitCheckerStart from '../src/rules/commit-checker-start.mjs';

const COMMIT_RULE = { id: 'no-console-log', on: 'edit', paths: ['src/**'], pattern: 'console\\.log\\(', action: 'deny', message: 'use the logger.', commit: true };
const gitIn = (repoRoot, ...gitArguments) => spawnSync('git', ['-C', repoRoot, '-c', 'user.name=t', '-c', 'user.email=t@t', ...gitArguments], { encoding: 'utf8' });

function createRepo(extraFiles = {}) {
  const repoRoot = mkdtempSync(join(tmpdir(), 'ai1-commit-hook-'));
  execFileSync('git', ['init', '-q', '-b', 'main', repoRoot]);
  const filesByPath = { '.ai1/config.json': JSON.stringify({ rules: [COMMIT_RULE] }), 'src/app.js': 'const a = 1;\n', ...extraFiles };
  for (const [relativePath, fileText] of Object.entries(filesByPath)) {
    mkdirSync(dirname(join(repoRoot, relativePath)), { recursive: true });
    writeFileSync(join(repoRoot, relativePath), fileText);
  }
  gitIn(repoRoot, 'add', '.');
  gitIn(repoRoot, 'commit', '-qm', 'init', '--no-verify');
  return repoRoot;
}

// A PATH with node and git but no ai1, as on a teammate's machine or in CI. On Windows the CI PATH has
// no ai1 already, and Git for Windows needs its own folders to run the hook's sh.
function pathWithoutAi1() {
  if (process.platform === 'win32') return process.env.PATH;
  const toolDirectories = ['node', 'git'].map((toolName) => dirname(execFileSync(process.platform === 'win32' ? 'where' : 'which', [toolName], { encoding: 'utf8' }).split(/\r?\n/)[0].trim()));
  return [...new Set(toolDirectories)].filter((toolDirectory) => !existsSync(join(toolDirectory, 'ai1'))).join(process.platform === 'win32' ? ';' : ':');
}

test('install-hook writes the checker and a pre-commit hook that refuses a breaking commit without ai1 on the PATH [guardrail-ratchet:S3]', () => {
  const repoRoot = createRepo();
  const { lines, exitCode } = installCommitHook(repoRoot);
  assert.equal(exitCode, 0);
  assert.match(lines.join('\n'), /check-rules\.mjs: written[\s\S]*pre-commit hook: written/);
  assert.equal(readCheckerState(repoRoot), 'current');
  assert.equal(describeCommitHook(repoRoot).hook, 'installed');
  const commitEnvironment = { ...process.env, PATH: pathWithoutAi1() };
  writeFileSync(join(repoRoot, 'src/app.js'), 'const a = 1;\nconsole.log(a);\n');
  gitIn(repoRoot, 'add', '-A');
  const refusedCommit = spawnSync('git', ['-C', repoRoot, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'bad'], { encoding: 'utf8', env: commitEnvironment });
  assert.notEqual(refusedCommit.status, 0);
  assert.match(refusedCommit.stderr, /src\/app\.js:2 \[no-console-log\] use the logger\./);
  writeFileSync(join(repoRoot, 'src/app.js'), 'const a = 1;\nlogger.info(a);\n');
  gitIn(repoRoot, 'add', '-A');
  const acceptedCommit = spawnSync('git', ['-C', repoRoot, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'good'], { encoding: 'utf8', env: commitEnvironment });
  assert.equal(acceptedCommit.status, 0, acceptedCommit.stderr);
});

test('the hook lets the commit through when Node is missing, saying so [guardrail-ratchet:S3]', { skip: process.platform === 'win32' }, () => {
  const repoRoot = createRepo();
  installCommitHook(repoRoot);
  const { hookPath } = describeCommitHook(repoRoot);
  const hookRun = spawnSync('/bin/sh', [hookPath], { cwd: repoRoot, encoding: 'utf8', env: { PATH: '/nonexistent' } });
  assert.equal(hookRun.status, 0);
  assert.match(hookRun.stdout, /ai1: node not found, repo rules not checked/);
});

test('the hook does nothing in a checkout whose branch has no checker yet (the hook is shared by every worktree)', { skip: process.platform === 'win32' }, () => {
  const repoRoot = createRepo();
  installCommitHook(repoRoot);
  const { hookPath } = describeCommitHook(repoRoot);
  rmSync(join(repoRoot, CHECKER_RELATIVE_PATH));
  const hookRun = spawnSync('/bin/sh', [hookPath], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(hookRun.status, 0);
  assert.equal(hookRun.stdout + hookRun.stderr, '');
});

test('an existing pre-commit or a hook manager is never overwritten: the line to add is printed', () => {
  const huskyRepo = createRepo({ '.husky/pre-commit': 'npm test\n' });
  const huskyResult = installCommitHook(huskyRepo);
  assert.match(huskyResult.lines.join('\n'), /hook manager \(husky\)[\s\S]*hook line: if \[ ! -f/);
  assert.equal(describeCommitHook(huskyRepo).hook, 'elsewhere');
  const ownHookRepo = createRepo();
  const { hookPath } = describeCommitHook(ownHookRepo);
  mkdirSync(dirname(hookPath), { recursive: true });
  writeFileSync(hookPath, '#!/bin/sh\nnpm run lint\n');
  assert.match(installCommitHook(ownHookRepo).lines.join('\n'), /already has a pre-commit hook/);
  assert.equal(readFileSync(hookPath, 'utf8'), '#!/bin/sh\nnpm run lint\n');
});

test('a re-run updates its own hook and an outdated checker; the session start says when it is outdated', () => {
  const repoRoot = createRepo();
  installCommitHook(repoRoot);
  writeFileSync(join(repoRoot, CHECKER_RELATIVE_PATH), '// older checker\n');
  const config = { rules: [COMMIT_RULE] };
  assert.equal(readCheckerState(repoRoot), 'outdated');
  assert.match(readOutdatedCheckerNotice(repoRoot, config), /older than this ai1's commit checker/);
  assert.match(commitCheckerStart.run({ projectRoot: repoRoot, config }).additionalContext || JSON.stringify(commitCheckerStart.run({ projectRoot: repoRoot, config })), /ai1 rules install-hook/);
  assert.match(installCommitHook(repoRoot).lines.join('\n'), /check-rules\.mjs: updated[\s\S]*pre-commit hook: updated/);
  assert.equal(readOutdatedCheckerNotice(repoRoot, config), null);
  assert.equal(readOutdatedCheckerNotice(repoRoot, { rules: [] }), null);
});
