// `ai1 test catches <commit> --tests <path> [--tests <path>...] -- <command>`: does today's test catch
// the bug? Checks out the commit from before the fix in a temporary detached worktree, copies today's
// tests over it, runs the command there (its words as given, no shell in between) and reads its exit
// code: 1 (the usual "some test failed") means the tests catch the bug, 0 means they pass with the bug
// (they do not catch it), anything else means the command did not get to run the tests (no verdict).
// An exit 1 is still no verdict when the output says no test ran, or when `--fails-with <pattern>` is
// given and the output does not match it (a setup step that failed with 1 is not a caught bug). The
// temporary worktree is always removed and the checkout this runs from is never changed: no commit,
// branch or push.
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
const OUTPUT_TAIL_LINES = 15;
const FAILURE_LINES_LIMIT = 30;
const TESTS_FAILED_EXIT_CODE = 1;
// What the usual runners print when they ran no test at all (pytest, node --test, jest, vitest, mocha).
const ZERO_TESTS_RUN_PATTERN = /collected 0 items|no tests ran|^# tests 0$|No tests found|No test files found|^\s*0 passing/im;
const FAILURE_LINE_PATTERN = /fail|error|assert|^E\s/i;

// { verdict, reason }: reason says why an exit 1 is not taken as a caught bug.
function readVerdict(commandStatus, outputText, failurePattern) {
  if (commandStatus === 0) return { verdict: 'not-caught' };
  if (commandStatus !== TESTS_FAILED_EXIT_CODE) return { verdict: 'no-verdict' };
  if (ZERO_TESTS_RUN_PATTERN.test(outputText)) return { verdict: 'no-verdict', reason: 'the output says no test ran' };
  if (failurePattern && !failurePattern.test(outputText)) return { verdict: 'no-verdict', reason: `exit 1, but the output does not match --fails-with ${failurePattern.source}` };
  return { verdict: 'caught' };
}

function splitOutputLines(outputText) {
  return outputText.replace(/\s+$/, '').split(/\r?\n/);
}

// The lines that name a failure (assertions, errors), so the one the skill asks to read shows even when
// it is far from the end; the whole output goes to a file anyway.
function pickFailureLines(outputText) {
  return splitOutputLines(outputText).filter((outputLine) => FAILURE_LINE_PATTERN.test(outputLine)).slice(0, FAILURE_LINES_LIMIT).join('\n');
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

// { verdict, reason, exitCode, commandStatus, oldCommitLine, outputText, failureLines, outputTail }.
// `commandWords` run as given (the program, then its arguments), so a `bash -c '<script>'` keeps its
// quoting; on Windows a `.cmd` runner (npm, npx) is given as `cmd /c npm test`. Throws (before touching anything)
// when the commit or a test path does not exist.
export function checkTestsCatchBug({ repoRoot, oldCommit, testPaths, commandWords, failurePattern = null, currentDirectory = repoRoot, environment = process.env }) {
  if (!testPaths.length) throw new Error('give the tests to copy with --tests <path>');
  if (!commandWords?.length) throw new Error('give the test command after --');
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
    const commandResult = spawnSync(commandWords[0], commandWords.slice(1), {
      cwd: oldCodeDirectory,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: { ...environment, AI1_MAIN_CHECKOUT: findMainCheckout(repoRoot) },
    });
    const commandStatus = commandResult.error ? null : commandResult.status;
    const outputText = `${commandResult.stdout || ''}${commandResult.stderr || ''}${commandResult.error ? `\n${commandResult.error.message}` : ''}`;
    const { verdict, reason } = readVerdict(commandStatus, outputText, failurePattern);
    return {
      verdict, reason, exitCode: CATCHES_EXIT_CODES[verdict], commandStatus, oldCommitLine, outputText,
      failureLines: pickFailureLines(outputText), outputTail: splitOutputLines(outputText).slice(-OUTPUT_TAIL_LINES).join('\n'),
    };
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
    'no-verdict': catchesResult.reason
      ? `NO VERDICT: ${catchesResult.reason}, so the failure may not be a test catching the bug (a setup step exiting 1?). Make the setup exit 3 when it fails, or pass --fails-with <pattern of the failing assertion>.`
      : `NO VERDICT: the command did not get to run the tests (exit ${catchesResult.commandStatus ?? 'none'}: it did not start, an import or setup failed, or the old code does not fit today's schema).`,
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
