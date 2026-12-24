// `ai1 test catches <commit> --tests <path> [--tests <path>...] -- <command>`: does today's test catch
// the bug? Checks out the commit from before the fix in a temporary detached worktree, copies today's
// tests over it, runs the command there and reads its exit code: 1 (the usual "some test failed") means
// the tests catch the bug, 0 means they pass with the bug (they do not catch it), anything else means
// the command did not get to run the tests (no verdict). The temporary worktree is always removed and
// the checkout this runs from is never changed: no commit, branch or push.
// The command runs with AI1_MAIN_CHECKOUT set to the main checkout, so it can use the virtualenv,
// node_modules or .env that live there. With `--plan <slug> --scenario S<n>` the verdict is appended to
// .ai1/work/<slug>/catches.jsonl, which `ai1 plan-done` reads for scenarios marked `(catches)`.

import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { runGit, tryGit } from '../core/git.mjs';
import { findMainCheckout } from '../core/project-roots.mjs';

export const CATCHES_EXIT_CODES = { caught: 0, 'not-caught': 10, 'no-verdict': 3 };
export const CATCHES_FILE_NAME = 'catches.jsonl';
const OUTPUT_TAIL_LINES = 40;
const TESTS_FAILED_EXIT_CODE = 1;

function readVerdict(commandStatus) {
  if (commandStatus === 0) return 'not-caught';
  if (commandStatus === TESTS_FAILED_EXIT_CODE) return 'caught';
  return 'no-verdict';
}

function lastLines(outputText, lineCount) {
  return outputText.replace(/\s+$/, '').split(/\r?\n/).slice(-lineCount).join('\n');
}

// Repo-relative path of a test path given from the current directory or the repo root.
function toRepoRelativePath(repoRoot, testPath, currentDirectory) {
  const candidatePaths = [resolve(currentDirectory, testPath), resolve(repoRoot, testPath)];
  const existingPath = candidatePaths.find((candidatePath) => existsSync(candidatePath));
  if (!existingPath) throw new Error(`no test at ${testPath}`);
  const relativePath = relative(repoRoot, existingPath);
  if (relativePath.startsWith('..')) throw new Error(`${testPath} is outside the repository`);
  return relativePath;
}

// { verdict, exitCode, commandStatus, oldCommitLine, outputTail }. Throws (before touching anything)
// when the commit or a test path does not exist.
export function checkTestsCatchBug({ repoRoot, oldCommit, testPaths, commandText, currentDirectory = repoRoot, environment = process.env }) {
  if (!testPaths.length) throw new Error('give the tests to copy with --tests <path>');
  if (!commandText) throw new Error('give the test command after --');
  if (!tryGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${oldCommit}^{commit}`])) throw new Error(`no commit ${oldCommit} in this repository`);
  const relativeTestPaths = testPaths.map((testPath) => toRepoRelativePath(repoRoot, testPath, currentDirectory));
  const oldCommitLine = tryGit(repoRoot, ['log', '--oneline', '-1', oldCommit]) || oldCommit;
  const oldCodeDirectory = mkdtempSync(join(tmpdir(), 'ai1-catches-'));
  try {
    runGit(repoRoot, ['worktree', 'add', '--quiet', '--detach', oldCodeDirectory, oldCommit]);
    for (const relativeTestPath of relativeTestPaths) {
      const copiedPath = join(oldCodeDirectory, relativeTestPath);
      rmSync(copiedPath, { recursive: true, force: true });
      mkdirSync(dirname(copiedPath), { recursive: true });
      cpSync(join(repoRoot, relativeTestPath), copiedPath, { recursive: true });
    }
    const commandResult = spawnSync(commandText, {
      cwd: oldCodeDirectory,
      shell: true,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: { ...environment, AI1_MAIN_CHECKOUT: findMainCheckout(repoRoot) },
    });
    const commandStatus = commandResult.error ? null : commandResult.status;
    const verdict = readVerdict(commandStatus);
    const outputText = `${commandResult.stdout || ''}${commandResult.stderr || ''}${commandResult.error ? `\n${commandResult.error.message}` : ''}`;
    return { verdict, exitCode: CATCHES_EXIT_CODES[verdict], commandStatus, oldCommitLine, outputTail: lastLines(outputText, OUTPUT_TAIL_LINES) };
  } finally {
    tryGit(repoRoot, ['worktree', 'remove', '--force', oldCodeDirectory]);
    rmSync(oldCodeDirectory, { recursive: true, force: true, maxRetries: 3 });
    tryGit(repoRoot, ['worktree', 'prune']);
  }
}

export function describeCatchesVerdict(catchesResult) {
  const verdictLines = {
    caught: 'CAUGHT: a test fails with the code from before the fix. Check in the output above that it fails on the bug it claims to catch, not on an earlier one.',
    'not-caught': 'NOT CAUGHT: the tests pass with the code from before the fix; they do not prove what they claim. Rework or drop them.',
    'no-verdict': `NO VERDICT: the command did not get to run the tests (exit ${catchesResult.commandStatus ?? 'none'}: it did not start, an import or setup failed, or the old code does not fit today's schema).`,
  };
  return verdictLines[catchesResult.verdict];
}

export function appendCatchesRecord(planDirectory, catchesRecord) {
  if (!existsSync(join(planDirectory, 'plan.md'))) throw new Error(`no plan at ${planDirectory}`);
  appendFileSync(join(planDirectory, CATCHES_FILE_NAME), `${JSON.stringify(catchesRecord)}\n`);
}

// Map scenarioId -> its latest record in the plan's catches.jsonl: a later "not caught" (tests reworked)
// replaces an earlier "caught". Unreadable lines are skipped.
export function readLatestCatchesRecords(planDirectory) {
  const latestRecords = new Map();
  const catchesPath = join(planDirectory, CATCHES_FILE_NAME);
  if (!existsSync(catchesPath)) return latestRecords;
  for (const recordLine of readFileSync(catchesPath, 'utf8').split('\n')) {
    if (!recordLine.trim()) continue;
    try {
      const catchesRecord = JSON.parse(recordLine);
      if (catchesRecord && typeof catchesRecord.scenario === 'string') latestRecords.set(catchesRecord.scenario, catchesRecord);
    } catch { /* a broken line proves nothing */ }
  }
  return latestRecords;
}
