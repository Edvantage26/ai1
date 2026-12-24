// ai1 check-rules: written by `ai1 rules install-hook`; do not edit, ai1 refreshes it.
// Checks the repo rules marked `"commit": true` in .ai1/config.json against a commit, for anyone (a person
// in a terminal, another agent, CI) with only Node and git: ai1 does not need to be installed.
//   node .ai1/hooks/check-rules.mjs [--staged]        the staged changes (pre-commit)
//   node .ai1/hooks/check-rules.mjs --range A..B      a range of commits (CI)
// Only added lines count (whitespace-only changes do not), so code already in the repo never blocks a
// commit. A rule with `pattern` is tested against each added line of the files its `paths` cover; a rule
// with only `paths` reports any change to those files. `deny` stops the commit (exit 1); `ask` only warns.
// Anything unexpected (no git, no config, a broken rule) lets the commit through with a notice.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_TESTED_CHARACTERS = 20000;
const GIT_TIMEOUT_MS = 30000;

// Same matching as src/core/path-glob.mjs of ai1 (a test keeps both in step): `**` any number of
// directories, `*` anything but `/`, `?` one character but `/`; a glob without `/` matches at any depth.
export function globToRegExp(globPattern) {
  const normalizedPattern = String(globPattern).replace(/^\.\//, '');
  const anchoredPattern = normalizedPattern.includes('/') ? normalizedPattern : `**/${normalizedPattern}`;
  let regexSource = '';
  for (let characterIndex = 0; characterIndex < anchoredPattern.length; characterIndex += 1) {
    const character = anchoredPattern[characterIndex];
    if (character === '*' && anchoredPattern[characterIndex + 1] === '*') {
      const isDirectoryWildcard = anchoredPattern[characterIndex + 2] === '/';
      regexSource += isDirectoryWildcard ? '(?:.*/)?' : '.*';
      characterIndex += isDirectoryWildcard ? 2 : 1;
    } else if (character === '*') regexSource += '[^/]*';
    else if (character === '?') regexSource += '[^/]';
    else regexSource += character.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${regexSource}$`);
}

export function matchesAnyGlob(relativePath, globPatterns) {
  return globPatterns.some((globPattern) => globToRegExp(globPattern).test(relativePath));
}

// A path from a `---`/`+++` header: git appends a tab to a name with a space and C-quotes a name with
// `"`, `\` or control characters ("b/a\"b.ts", octal escapes as bytes).
export function parseHeaderPath(headerPath) {
  const trimmedPath = headerPath.replace(/\t$/, '');
  if (!trimmedPath.startsWith('"')) return trimmedPath;
  const escapes = { n: 10, t: 9, r: 13, b: 8, f: 12, v: 11, a: 7, '"': 34, '\\': 92 };
  const pathBytes = [];
  for (let characterIndex = 1; characterIndex < trimmedPath.length - 1; characterIndex += 1) {
    const character = trimmedPath[characterIndex];
    if (character !== '\\') {
      pathBytes.push(...Buffer.from(character, 'utf8'));
      continue;
    }
    const escapedCharacter = trimmedPath[characterIndex + 1];
    if (/[0-7]/.test(escapedCharacter)) {
      pathBytes.push(parseInt(trimmedPath.slice(characterIndex + 1, characterIndex + 4), 8));
      characterIndex += 3;
    } else {
      pathBytes.push(escapes[escapedCharacter] ?? escapedCharacter.charCodeAt(0));
      characterIndex += 1;
    }
  }
  return Buffer.from(pathBytes).toString('utf8');
}

// Added lines per file from `git diff -U0`: Map(path -> [{ lineNumber, text }]). `---`/`+++` are headers
// only between `diff --git` and the first hunk, so an added line that starts with `++ ` stays a line.
export function parseAddedLines(diffText) {
  const addedLinesByFile = new Map();
  let currentFile = null;
  let isInFileHeader = false;
  let nextLineNumber = 0;
  for (const rawLine of String(diffText).split('\n')) {
    const diffLine = rawLine.replace(/\r$/, '');
    if (diffLine.startsWith('diff --git ')) {
      isInFileHeader = true;
      currentFile = null;
      continue;
    }
    if (isInFileHeader) {
      if (diffLine.startsWith('+++ ')) {
        const targetPath = parseHeaderPath(diffLine.slice(4));
        currentFile = targetPath === '/dev/null' ? null : targetPath.replace(/^b\//, '');
        if (currentFile && !addedLinesByFile.has(currentFile)) addedLinesByFile.set(currentFile, []);
        continue;
      }
      if (!diffLine.startsWith('@@ ')) continue;
      isInFileHeader = false;
    }
    const hunkHeader = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(diffLine);
    if (hunkHeader) {
      nextLineNumber = Number(hunkHeader[1]);
      continue;
    }
    if (currentFile && diffLine.startsWith('+')) {
      addedLinesByFile.get(currentFile).push({ lineNumber: nextLineNumber, text: diffLine.slice(1) });
      nextLineNumber += 1;
    }
  }
  return addedLinesByFile;
}

// The same checks the agent side makes (ai1's src/core/repo-rules-config.mjs) for the fields used here:
// a rule the agent would drop is skipped with a notice, so a rule never acts one way at commit and another
// for the agent.
const RULE_ID_SHAPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_RULE_PATTERN_LENGTH = 300;
function listCommitRuleProblems(repoRule) {
  const ruleProblems = [];
  if (!['ask', 'deny'].includes(repoRule.action)) ruleProblems.push('"action" must be ask or deny');
  if (repoRule.flags !== undefined && !(typeof repoRule.flags === 'string' && /^[imsu]*$/.test(repoRule.flags))) ruleProblems.push('"flags" may only hold i, m, s or u');
  if (repoRule.paths !== undefined && !(Array.isArray(repoRule.paths) && repoRule.paths.length && repoRule.paths.every((pathGlob) => typeof pathGlob === 'string' && pathGlob.trim()))) ruleProblems.push('"paths" must be a non-empty list of globs');
  if (repoRule.pattern !== undefined && !(typeof repoRule.pattern === 'string' && repoRule.pattern && repoRule.pattern.length <= MAX_RULE_PATTERN_LENGTH)) ruleProblems.push(`"pattern" must be 1-${MAX_RULE_PATTERN_LENGTH} characters`);
  if (repoRule.pattern === undefined && repoRule.paths === undefined) ruleProblems.push('needs "pattern", "paths" or both');
  if (typeof repoRule.message !== 'string' || !repoRule.message.trim()) ruleProblems.push('"message" is missing');
  return ruleProblems;
}

export function selectCommitRules(repoConfig, notices = []) {
  const repoRules = Array.isArray(repoConfig?.rules) ? repoConfig.rules : [];
  return repoRules.filter((repoRule) => repoRule && repoRule.on === 'edit' && repoRule.commit === true).filter((repoRule) => {
    const ruleProblems = typeof repoRule.id === 'string' && RULE_ID_SHAPE.test(repoRule.id) ? listCommitRuleProblems(repoRule) : ['"id" must be kebab-case'];
    if (ruleProblems.length) notices.push(`ai1: rule ${typeof repoRule.id === 'string' ? repoRule.id : '(no id)'} is ignored: ${ruleProblems.join('; ')}.`);
    return !ruleProblems.length;
  });
}

// [{ repoRule, filePath, lineNumber? }] for the rules a change breaks; broken rules go to `notices`.
export function findCommitRuleMatches({ commitRules, addedLinesByFile, changedFiles, notices = [] }) {
  const ruleMatches = [];
  for (const repoRule of commitRules) {
    let rulePattern = null;
    if (repoRule.pattern !== undefined) {
      try {
        rulePattern = new RegExp(repoRule.pattern, repoRule.flags || '');
      } catch {
        notices.push(`ai1: rule ${repoRule.id} has a pattern that does not compile; skipped.`);
        continue;
      }
    }
    const coversFile = (filePath) => !Array.isArray(repoRule.paths) || matchesAnyGlob(filePath, repoRule.paths);
    if (!rulePattern) {
      if (!Array.isArray(repoRule.paths)) continue;
      changedFiles.filter(coversFile).forEach((filePath) => ruleMatches.push({ repoRule, filePath }));
      continue;
    }
    for (const [filePath, addedLines] of addedLinesByFile) {
      if (!coversFile(filePath)) continue;
      addedLines.filter((addedLine) => rulePattern.test(addedLine.text.slice(0, MAX_TESTED_CHARACTERS)))
        .forEach((addedLine) => ruleMatches.push({ repoRule, filePath, lineNumber: addedLine.lineNumber }));
    }
  }
  return ruleMatches;
}

function runGit(gitArguments, workingDirectory) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...gitArguments], {
    cwd: workingDirectory, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// { range }: null for the staged changes; undefined when --range has no usable A..B value.
function parseArguments(commandArguments) {
  const rangeArgumentIndex = commandArguments.findIndex((commandArgument) => commandArgument === '--range' || commandArgument.startsWith('--range='));
  if (rangeArgumentIndex < 0) return { range: null };
  const rangeArgument = commandArguments[rangeArgumentIndex];
  const rangeValue = rangeArgument === '--range' ? commandArguments[rangeArgumentIndex + 1] : rangeArgument.slice('--range='.length);
  return { range: rangeValue && !rangeValue.startsWith('-') ? rangeValue : undefined };
}

// Returns the exit code; prints to `writeLine` (stderr by default).
export function checkRules({ commandArguments = [], workingDirectory = process.cwd(), writeLine = (lineText) => process.stderr.write(`${lineText}\n`) } = {}) {
  let repoRoot;
  try {
    repoRoot = runGit(['rev-parse', '--show-toplevel'], workingDirectory).trim();
  } catch {
    writeLine('ai1: not a git repository or git not found; repo rules not checked.');
    return 0;
  }
  let repoConfig;
  try {
    repoConfig = JSON.parse(readFileSync(join(repoRoot, '.ai1', 'config.json'), 'utf8'));
  } catch {
    return 0;
  }
  const notices = [];
  const commitRules = selectCommitRules(repoConfig, notices);
  notices.forEach((noticeText) => writeLine(noticeText));
  notices.length = 0;
  if (!commitRules.length) return 0;
  const { range } = parseArguments(commandArguments);
  if (range === undefined) {
    // A usage mistake, not an internal error: exit 2 so a CI job does not pass without checking.
    writeLine('ai1: --range needs A..B (e.g. --range origin/main..HEAD); repo rules not checked.');
    return 2;
  }
  const diffTarget = range ? [range] : ['--cached'];
  let addedLinesByFile;
  let changedFiles;
  try {
    addedLinesByFile = parseAddedLines(runGit(['diff', '--no-color', '--no-ext-diff', '-U0', '-w', ...diffTarget], repoRoot));
    changedFiles = runGit(['diff', '--name-only', '-z', '--no-ext-diff', ...diffTarget], repoRoot).split('\0').filter(Boolean);
  } catch (gitError) {
    writeLine(`ai1: git diff failed (${String(gitError.message).split('\n')[0]}); repo rules not checked.`);
    return 0;
  }
  const ruleMatches = findCommitRuleMatches({ commitRules, addedLinesByFile, changedFiles, notices });
  notices.forEach((noticeText) => writeLine(noticeText));
  if (!ruleMatches.length) return 0;
  const describeMatch = ({ repoRule, filePath, lineNumber }) => `  ${filePath}${lineNumber ? `:${lineNumber}` : ''} [${repoRule.id}] ${repoRule.message}`;
  const deniedMatches = ruleMatches.filter(({ repoRule }) => repoRule.action === 'deny');
  const warnedMatches = ruleMatches.filter(({ repoRule }) => repoRule.action !== 'deny');
  if (warnedMatches.length) {
    writeLine('ai1: repo rules to look at (not blocking):');
    warnedMatches.forEach((ruleMatch) => writeLine(describeMatch(ruleMatch)));
  }
  if (deniedMatches.length) {
    writeLine('ai1: commit refused by the repo rules in .ai1/config.json:');
    deniedMatches.forEach((ruleMatch) => writeLine(describeMatch(ruleMatch)));
    return 1;
  }
  return 0;
}

const isRunDirectly = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isRunDirectly) {
  try {
    process.exitCode = checkRules({ commandArguments: process.argv.slice(2) });
  } catch (internalError) {
    process.stderr.write(`ai1: check-rules failed (${internalError.message}); repo rules not checked.\n`);
  }
}
