// The commit side of the repo rules: `ai1 rules install-hook` copies the standalone checker
// (templates/hooks/check-rules.mjs) to .ai1/hooks/check-rules.mjs, committed, so anyone with Node and git
// gets the rules marked `"commit": true` checked, and wires it as the pre-commit hook unless the repo
// already has one or uses a hook manager (then it prints the line to add). `ai1 status` and the session
// start say when the committed copy is older than this ai1's checker.

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CHECKER_RELATIVE_PATH = '.ai1/hooks/check-rules.mjs';
const CHECKER_TEMPLATE_PATH = fileURLToPath(new URL('../../templates/hooks/check-rules.mjs', import.meta.url));
const HOOK_MARKER = '# ai1 check-rules (ai1 rules install-hook)';
// POSIX sh: Git for Windows runs hooks with its own sh too. Without Node the commit goes through, and so
// it does in a checkout whose branch has no checker yet (the hook is shared by every worktree of the clone).
export const HOOK_LINE = `if [ ! -f ${CHECKER_RELATIVE_PATH} ]; then :; elif command -v node >/dev/null 2>&1; then node ${CHECKER_RELATIVE_PATH} --staged || exit 1; else echo "ai1: node not found, repo rules not checked"; fi`;
const HOOK_MANAGER_MARKERS = [
  { name: 'husky', relativePath: '.husky' },
  { name: 'lefthook', relativePath: 'lefthook.yml' },
  { name: 'lefthook', relativePath: 'lefthook.yaml' },
  { name: 'lefthook', relativePath: '.lefthook.yml' },
  { name: 'pre-commit', relativePath: '.pre-commit-config.yaml' },
];
const GIT_TIMEOUT_MS = 5000;

function readTextOrNull(filePath) {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

// Line endings do not make a copy outdated (a checkout with autocrlf rewrites them).
const normalizeLineEndings = (fileText) => fileText.replace(/\r\n/g, '\n');

export function countCommitRules(ai1Config) {
  return (Array.isArray(ai1Config?.rules) ? ai1Config.rules : []).filter((repoRule) => repoRule?.on === 'edit' && repoRule?.commit === true).length;
}

// 'missing' | 'current' | 'outdated'
export function readCheckerState(repoRoot) {
  const committedChecker = readTextOrNull(join(repoRoot, CHECKER_RELATIVE_PATH));
  if (committedChecker === null) return 'missing';
  return normalizeLineEndings(committedChecker) === normalizeLineEndings(readFileSync(CHECKER_TEMPLATE_PATH, 'utf8')) ? 'current' : 'outdated';
}

function findHooksDirectory(repoRoot) {
  try {
    const hooksPath = execFileSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: repoRoot, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return isAbsolute(hooksPath) ? hooksPath : join(repoRoot, hooksPath);
  } catch {
    return null;
  }
}

function readCustomHooksPath(repoRoot) {
  try {
    return execFileSync('git', ['config', '--get', 'core.hooksPath'], { cwd: repoRoot, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

function findHookManager(repoRoot) {
  const managerMarker = HOOK_MANAGER_MARKERS.find((hookManager) => existsSync(join(repoRoot, hookManager.relativePath)));
  return managerMarker ? managerMarker.name : null;
}

// { hook: 'installed' | 'missing' | 'elsewhere', manager, hookPath }
export function describeCommitHook(repoRoot) {
  const hooksDirectory = findHooksDirectory(repoRoot);
  const hookPath = hooksDirectory ? join(hooksDirectory, 'pre-commit') : null;
  const hookText = hookPath ? readTextOrNull(hookPath) : null;
  const manager = findHookManager(repoRoot) || (readCustomHooksPath(repoRoot) ? 'core.hooksPath' : null);
  if (hookText?.includes(HOOK_MARKER) || hookText?.includes(CHECKER_RELATIVE_PATH)) return { hook: 'installed', manager, hookPath };
  return { hook: hookText !== null || manager ? 'elsewhere' : 'missing', manager, hookPath };
}

// Copies the checker and wires the hook when it is safe to. Returns { lines, exitCode }.
export function installCommitHook(repoRoot) {
  const outputLines = [];
  const checkerPath = join(repoRoot, CHECKER_RELATIVE_PATH);
  const checkerStateBefore = readCheckerState(repoRoot);
  mkdirSync(dirname(checkerPath), { recursive: true });
  writeFileSync(checkerPath, readFileSync(CHECKER_TEMPLATE_PATH, 'utf8'));
  outputLines.push(`${CHECKER_RELATIVE_PATH}: ${{ missing: 'written', outdated: 'updated', current: 'already current' }[checkerStateBefore]} (commit it: teammates and CI run it with only Node and git)`);
  const hookDescription = describeCommitHook(repoRoot);
  const hookOwnedByAi1 = hookDescription.hook === 'installed' && readTextOrNull(hookDescription.hookPath)?.includes(HOOK_MARKER);
  if (hookDescription.hook === 'missing' || hookOwnedByAi1) {
    if (!hookDescription.hookPath) {
      outputLines.push('pre-commit hook: not a git repository, nothing wired');
      return { lines: outputLines, exitCode: 1 };
    }
    mkdirSync(dirname(hookDescription.hookPath), { recursive: true });
    writeFileSync(hookDescription.hookPath, `#!/bin/sh\n${HOOK_MARKER}\n${HOOK_LINE}\n`);
    try {
      chmodSync(hookDescription.hookPath, 0o755);
    } catch {
      // Best effort: Windows has no execute bit and Git for Windows runs the hook anyway.
    }
    outputLines.push(`pre-commit hook: ${hookOwnedByAi1 ? 'updated' : 'written'} at ${hookDescription.hookPath} (this clone only; a team wires the line below in its hook manager)`);
  } else if (hookDescription.hook === 'installed') {
    outputLines.push(`pre-commit hook: already runs the checker (${hookDescription.hookPath})`);
  } else {
    outputLines.push(`pre-commit hook: not written, the repo already has ${hookDescription.manager ? `a hook manager (${hookDescription.manager})` : `a pre-commit hook (${hookDescription.hookPath})`}. Add this line to its pre-commit, after the person's yes:`);
  }
  outputLines.push(`hook line: ${HOOK_LINE}`);
  outputLines.push(`CI: node ${CHECKER_RELATIVE_PATH} --range origin/<trunk>..HEAD`);
  return { lines: outputLines, exitCode: 0 };
}

// One line for the session start when the committed checker is older than this ai1's, else null.
export function readOutdatedCheckerNotice(repoRoot, ai1Config) {
  if (!countCommitRules(ai1Config)) return null;
  try {
    return readCheckerState(repoRoot) === 'outdated'
      ? `${CHECKER_RELATIVE_PATH} is older than this ai1's commit checker: offer the person to run \`ai1 rules install-hook\` and commit it.`
      : null;
  } catch {
    return null;
  }
}

export const RULES_USAGE = 'ai1 rules install-hook | ai1 rules status';

export function runRulesCommand(repoRoot, commandArguments, { ai1Config }) {
  const [subcommandName] = commandArguments;
  if (subcommandName === 'install-hook') {
    const { lines, exitCode } = installCommitHook(repoRoot);
    lines.forEach((outputLine) => console.log(outputLine));
    return exitCode;
  }
  if (subcommandName === 'status') {
    console.log(describeCommitRulesLine(repoRoot, ai1Config));
    return 0;
  }
  console.error(`usage: ${RULES_USAGE}`);
  return 1;
}

export function describeCommitRulesLine(repoRoot, ai1Config) {
  const commitRuleCount = countCommitRules(ai1Config);
  const checkerState = readCheckerState(repoRoot);
  const { hook, manager } = describeCommitHook(repoRoot);
  const hookText = { installed: 'wired', missing: 'not wired', elsewhere: `not wired here${manager ? ` (${manager}: add the hook line there)` : ' (another pre-commit hook)'}` }[hook];
  const advice = commitRuleCount && (checkerState !== 'current' || hook !== 'installed') ? ' (ai1 rules install-hook)' : '';
  return `commit rules: ${commitRuleCount} | checker ${CHECKER_RELATIVE_PATH}: ${checkerState} | pre-commit hook: ${hookText}${advice}`;
}

// The raw .ai1/config.json (or null): the commit side reads `commit` before any validation, as the checker does.
export function readRepoConfigFile(repoRoot) {
  try {
    return JSON.parse(readFileSync(join(repoRoot, '.ai1', 'config.json'), 'utf8'));
  } catch {
    return null;
  }
}
