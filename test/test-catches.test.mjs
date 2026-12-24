import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTemporaryProject } from './helpers.mjs';
import { checkTestsCatchBug, readLatestCatchesRecords, CATCHES_EXIT_CODES } from '../src/test/test-catches.mjs';
import { runTestCommand } from '../src/cli/test-command.mjs';

// A fix in two commits: the bug (the email is not lowercased), then the fix. The test checks the
// fixed behaviour; run with `node <test file>`, it exits 1 on a failed assertion.
const BUGGY_CODE = "export function normalizeEmail(emailText) { return emailText.trim(); }\n";
const FIXED_CODE = "export function normalizeEmail(emailText) { return emailText.trim().toLowerCase(); }\n";
const CATCHING_TEST = "import assert from 'node:assert/strict';\nimport { normalizeEmail } from '../src/email.mjs';\nassert.equal(normalizeEmail(' Ana@Example.com '), 'ana@example.com', 'the email is stored lowercased');\n";
const NOT_CATCHING_TEST = "import assert from 'node:assert/strict';\nimport { normalizeEmail } from '../src/email.mjs';\nassert.equal(normalizeEmail(' ana@example.com '), 'ana@example.com');\n";
const NODE_COMMAND = process.execPath;

function git(repoRoot, gitArguments) {
  return execFileSync('git', ['-C', repoRoot, ...gitArguments], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function createRepoWithFix() {
  const repoRoot = createTemporaryProject({ version: 2 });
  git(repoRoot, ['init', '-q', '-b', 'main']);
  git(repoRoot, ['config', 'user.email', 'test@example.com']);
  git(repoRoot, ['config', 'user.name', 'Test']);
  git(repoRoot, ['config', 'core.autocrlf', 'false']);
  mkdirSync(join(repoRoot, 'src'));
  mkdirSync(join(repoRoot, 'tests'));
  writeFileSync(join(repoRoot, 'src', 'email.mjs'), BUGGY_CODE);
  writeFileSync(join(repoRoot, 'package.json'), '{"type":"module"}\n');
  git(repoRoot, ['add', '-A']);
  git(repoRoot, ['commit', '-q', '-m', 'email as typed']);
  const commitBeforeFix = git(repoRoot, ['rev-parse', 'HEAD']);
  writeFileSync(join(repoRoot, 'src', 'email.mjs'), FIXED_CODE);
  writeFileSync(join(repoRoot, 'tests', 'email.test.mjs'), CATCHING_TEST);
  writeFileSync(join(repoRoot, 'tests', 'weak.test.mjs'), NOT_CATCHING_TEST);
  git(repoRoot, ['add', '-A']);
  git(repoRoot, ['commit', '-q', '-m', 'fix: lowercase the email']);
  return { repoRoot, commitBeforeFix };
}

function listCatchesWorktrees() {
  return readdirSync(tmpdir()).filter((entryName) => entryName.startsWith('ai1-catches-'));
}

function assertCheckoutUntouched(repoRoot, headBefore) {
  assert.equal(git(repoRoot, ['rev-parse', 'HEAD']), headBefore);
  assert.equal(git(repoRoot, ['status', '--porcelain', '--untracked-files=no']), '');
  assert.equal(git(repoRoot, ['worktree', 'list', '--porcelain']).split('\n').filter((porcelainLine) => porcelainLine.startsWith('worktree ')).length, 1);
}

test('test catches: a test of the fixed state fails on the old code (0), a weak one passes (10), a command that does not start has no verdict (3) [pre-release-testing:S12]', () => {
  const { repoRoot, commitBeforeFix } = createRepoWithFix();
  const headBefore = git(repoRoot, ['rev-parse', 'HEAD']);
  const worktreesBefore = listCatchesWorktrees();

  const caughtResult = checkTestsCatchBug({ repoRoot, oldCommit: commitBeforeFix, testPaths: ['tests/email.test.mjs'], commandWords: [NODE_COMMAND, 'tests/email.test.mjs'] });
  assert.equal(caughtResult.verdict, 'caught');
  assert.equal(caughtResult.exitCode, CATCHES_EXIT_CODES.caught);
  // The failing assertion shows among the failure lines even when it is far from the end of the output.
  assert.match(caughtResult.failureLines, /AssertionError.*the email is stored lowercased/);
  assert.match(caughtResult.oldCommitLine, /email as typed/);
  assertCheckoutUntouched(repoRoot, headBefore);

  const notCaughtResult = checkTestsCatchBug({ repoRoot, oldCommit: commitBeforeFix, testPaths: ['tests/weak.test.mjs'], commandWords: [NODE_COMMAND, 'tests/weak.test.mjs'] });
  assert.equal(notCaughtResult.exitCode, 10);
  assertCheckoutUntouched(repoRoot, headBefore);

  // A runner that stops before the tests (a collection or import error) exits with something else than 1.
  const noVerdictResult = checkTestsCatchBug({ repoRoot, oldCommit: commitBeforeFix, testPaths: ['tests/email.test.mjs'], commandWords: [NODE_COMMAND, '-e', 'process.exit(2)'] });
  assert.equal(noVerdictResult.exitCode, 3);
  assertCheckoutUntouched(repoRoot, headBefore);
  const missingRunnerResult = checkTestsCatchBug({ repoRoot, oldCommit: commitBeforeFix, testPaths: ['tests/email.test.mjs'], commandWords: ['ai1-no-such-test-runner-xyz', 'tests'] });
  assert.equal(missingRunnerResult.exitCode, 3);
  assert.deepEqual(listCatchesWorktrees(), worktreesBefore);
});

test('test catches: the command words keep their quoting, and an exit 1 that is not a failing test has no verdict', () => {
  const { repoRoot, commitBeforeFix } = createRepoWithFix();
  // A script given as one word reaches the program whole: spaces and quotes inside it are not split.
  const quotedResult = checkTestsCatchBug({ repoRoot, oldCommit: commitBeforeFix, testPaths: ['tests'], commandWords: [NODE_COMMAND, '-e', 'console.log("a b" + " c"); process.exit(0)'] });
  assert.match(quotedResult.outputText, /^a b c$/m);
  // A setup step that fails with 1 before any test runs: the output says no test ran.
  const setupFailedResult = checkTestsCatchBug({ repoRoot, oldCommit: commitBeforeFix, testPaths: ['tests'], commandWords: [NODE_COMMAND, '-e', 'console.log("# tests 0"); process.exit(1)'] });
  assert.equal(setupFailedResult.exitCode, CATCHES_EXIT_CODES['no-verdict']);
  assert.match(setupFailedResult.reason, /no test ran/);
  // With --fails-with, an exit 1 counts only when the output names the expected failure.
  const otherFailureResult = checkTestsCatchBug({ repoRoot, oldCommit: commitBeforeFix, testPaths: ['tests/email.test.mjs'], commandWords: [NODE_COMMAND, 'tests/email.test.mjs'], failurePattern: /the welcome email was sent/ });
  assert.equal(otherFailureResult.exitCode, CATCHES_EXIT_CODES['no-verdict']);
  const expectedFailureResult = checkTestsCatchBug({ repoRoot, oldCommit: commitBeforeFix, testPaths: ['tests/email.test.mjs'], commandWords: [NODE_COMMAND, 'tests/email.test.mjs'], failurePattern: /stored lowercased/ });
  assert.equal(expectedFailureResult.exitCode, CATCHES_EXIT_CODES.caught);
});

test('test catches: the command gets the main checkout in AI1_MAIN_CHECKOUT', () => {
  const { repoRoot, commitBeforeFix } = createRepoWithFix();
  const catchesResult = checkTestsCatchBug({ repoRoot, oldCommit: commitBeforeFix, testPaths: ['tests'], commandWords: [NODE_COMMAND, '-e', "console.log('main=' + process.env.AI1_MAIN_CHECKOUT)"] });
  assert.equal(catchesResult.exitCode, 10);
  const mainCheckoutPath = /main=(.+)/.exec(catchesResult.outputText)?.[1].trim();
  assert.ok(mainCheckoutPath && existsSync(join(mainCheckoutPath, 'src', 'email.mjs')), catchesResult.outputTail);
  assert.equal(readFileSync(join(mainCheckoutPath, 'src', 'email.mjs'), 'utf8'), FIXED_CODE);
});

test('test catches: a missing commit or test fails before touching anything', () => {
  const { repoRoot } = createRepoWithFix();
  assert.throws(() => checkTestsCatchBug({ repoRoot, oldCommit: 'deadbeef', testPaths: ['tests'], commandWords: ['x'] }), /no commit deadbeef/);
  assert.throws(() => checkTestsCatchBug({ repoRoot, oldCommit: 'HEAD~1', testPaths: ['tests/none.mjs'], commandWords: ['x'] }), /no test at tests\/none\.mjs/);
});

test('test catches --plan --scenario records the verdict for plan-done', () => {
  const { repoRoot, commitBeforeFix } = createRepoWithFix();
  const planDirectory = join(repoRoot, '.ai1', 'work', 'fix-email');
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'plan.md'), '---\nsize: plan\nstatus: active\ntitle: fix\n---\n');
  const printedLines = [];
  const originalLog = console.log;
  console.log = (printedText) => printedLines.push(String(printedText));
  let exitCode;
  try {
    exitCode = runTestCommand(repoRoot, ['catches', commitBeforeFix, '--tests', 'tests/email.test.mjs', '--plan', 'fix-email', '--scenario', 'S1', '--', NODE_COMMAND, 'tests/email.test.mjs']);
  } finally {
    console.log = originalLog;
  }
  assert.equal(exitCode, 0);
  assert.match(printedLines.join('\n'), /CAUGHT/);
  const latestRecords = readLatestCatchesRecords(planDirectory);
  assert.equal(latestRecords.get('S1').verdict, 'caught');
  assert.ok(existsSync(join(planDirectory, 'catches.jsonl')));
  assert.equal(readFileSync(join(planDirectory, 'catches.jsonl'), 'utf8').trim().split('\n').length, 1);
  // The whole output is kept next to the plan, and its path is printed.
  assert.match(readFileSync(join(planDirectory, 'catches-S1.log'), 'utf8'), /the email is stored lowercased/);
  assert.match(printedLines.join('\n'), /Whole output: .*catches-S1\.log/);
  assert.throws(() => runTestCommand(repoRoot, ['catches', commitBeforeFix, '--tests', 'tests', '--plan', 'nope', '--scenario', 'S1', '--', 'x']), /no plan at/);
});
