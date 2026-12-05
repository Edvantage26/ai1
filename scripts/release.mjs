#!/usr/bin/env node
// Development script: the fixed steps of an ai1 release (the project skill `release` drives the rest:
// choosing the version, tests, commit, tag, push, CI and updating the installed plugin).
//
//   npm run release -- 0.74.0      # writes the version in plugin.json, marketplace.json, package.json
//                                  # and the status line of .ai1/okf/overview.md (and its `generated`)
//   npm run release -- --scan      # lists tracked lines that may be private before tagging (public repo)
//
// The scan has generic patterns only; the person's own private words (client names, hostnames) go one
// per line in `.ai1/local/release-private-patterns.txt`, which git ignores. Every hit is read by a
// person or the agent: an expected one (an example, the author) stays.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const OVERVIEW_PATH = join('.ai1', 'okf', 'overview.md');
const OVERVIEW_STATUS_PATTERN = /^v\d+\.\d+\.\d+ \(\d{4}-\d{2}-\d{2}\)\./m;
const LOCAL_PRIVATE_PATTERNS_PATH = join('.ai1', 'local', 'release-private-patterns.txt');
// Machine paths and IPv4 addresses; THIRD-PARTY.md, licenses and tests' fixtures are expected to hold some.
export const GENERIC_PRIVATE_PATTERNS = ['/home/[a-z]', '/Users/[A-Za-z]', '\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b'];
const SCAN_SKIPPED_PATHS = [':!THIRD-PARTY.md', ':!licenses', ':!vendor'];

function readJsonFile(repositoryRoot, relativePath) {
  return JSON.parse(readFileSync(join(repositoryRoot, relativePath), 'utf8'));
}

function writeJsonFile(repositoryRoot, relativePath, value) {
  writeFileSync(join(repositoryRoot, relativePath), `${JSON.stringify(value, null, 2)}\n`);
}

export function readCurrentVersion(repositoryRoot) {
  return readJsonFile(repositoryRoot, join('.claude-plugin', 'plugin.json')).version;
}

function compareVersions(firstVersion, secondVersion) {
  const firstParts = firstVersion.split('.').map(Number);
  const secondParts = secondVersion.split('.').map(Number);
  for (let partIndex = 0; partIndex < 3; partIndex += 1) {
    if (firstParts[partIndex] !== secondParts[partIndex]) return firstParts[partIndex] - secondParts[partIndex];
  }
  return 0;
}

// Writes `newVersion` in the four places a test keeps in sync; refuses a version that is not newer.
// Returns the relative paths it wrote.
export function bumpReleaseVersion(repositoryRoot, newVersion, { now = new Date() } = {}) {
  if (!VERSION_PATTERN.test(newVersion || '')) throw new Error(`the version must look like 1.2.3, got "${newVersion || ''}"`);
  const currentVersion = readCurrentVersion(repositoryRoot);
  if (compareVersions(newVersion, currentVersion) <= 0) throw new Error(`${newVersion} is not newer than the current ${currentVersion}`);
  const pluginManifest = readJsonFile(repositoryRoot, join('.claude-plugin', 'plugin.json'));
  writeJsonFile(repositoryRoot, join('.claude-plugin', 'plugin.json'), { ...pluginManifest, version: newVersion });
  const marketplaceManifest = readJsonFile(repositoryRoot, join('.claude-plugin', 'marketplace.json'));
  writeJsonFile(repositoryRoot, join('.claude-plugin', 'marketplace.json'), { ...marketplaceManifest, metadata: { ...marketplaceManifest.metadata, version: newVersion } });
  const packageManifest = readJsonFile(repositoryRoot, 'package.json');
  writeJsonFile(repositoryRoot, 'package.json', { ...packageManifest, version: newVersion });
  const overviewText = readFileSync(join(repositoryRoot, OVERVIEW_PATH), 'utf8');
  if (!OVERVIEW_STATUS_PATTERN.test(overviewText)) throw new Error(`${OVERVIEW_PATH} has no status line "vX.Y.Z (YYYY-MM-DD)." to update`);
  const timestamp = `${now.toISOString().slice(0, 19)}Z`;
  const updatedOverview = overviewText
    .replace(OVERVIEW_STATUS_PATTERN, `v${newVersion} (${timestamp.slice(0, 10)}).`)
    // \r?\n: a Windows checkout has CRLF line ends.
    .replace(/^(generated:\r?\n(?: {2}by: [^\r\n]*\r?\n)? {2}at: )'[^']*'/m, `$1'${timestamp}'`);
  writeFileSync(join(repositoryRoot, OVERVIEW_PATH), updatedOverview);
  return [join('.claude-plugin', 'plugin.json'), join('.claude-plugin', 'marketplace.json'), 'package.json', OVERVIEW_PATH].map((relativePath) => relativePath.split('\\').join('/'));
}

// The tracked lines matching a private pattern: generic ones plus the person's local list.
// Returns ["path:line:text", ...]; git missing or failing is an error, not a clean result.
export function scanForPrivateText(repositoryRoot) {
  const localPatternsPath = join(repositoryRoot, LOCAL_PRIVATE_PATTERNS_PATH);
  const localPatterns = existsSync(localPatternsPath)
    ? readFileSync(localPatternsPath, 'utf8').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
    : [];
  const patternArguments = [...GENERIC_PRIVATE_PATTERNS, ...localPatterns].flatMap((privatePattern) => ['-e', privatePattern]);
  const grepResult = spawnSync('git', ['grep', '-n', '-I', '-i', '-P', ...patternArguments, '--', '.', ...SCAN_SKIPPED_PATHS], { cwd: repositoryRoot, encoding: 'utf8', timeout: 30000 });
  if (grepResult.error) throw new Error(`git grep could not run: ${grepResult.error.message}`);
  if (grepResult.status === 1) return [];
  if (grepResult.status !== 0) throw new Error(`git grep failed: ${grepResult.stderr.trim()}`);
  return grepResult.stdout.split('\n').filter(Boolean);
}

function main(commandArguments) {
  const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
  if (commandArguments[0] === '--scan') {
    const privateHits = scanForPrivateText(repositoryRoot);
    console.log(privateHits.length ? privateHits.join('\n') : 'no tracked line matches a private pattern');
    console.log(`\n${privateHits.length} hit(s); read each one: only generic examples may stay.${existsSync(join(repositoryRoot, LOCAL_PRIVATE_PATTERNS_PATH)) ? '' : ` (No ${LOCAL_PRIVATE_PATTERNS_PATH}: only generic patterns were used.)`}`);
    return 0;
  }
  const writtenPaths = bumpReleaseVersion(repositoryRoot, commandArguments[0]);
  console.log(`version ${commandArguments[0]} written in: ${writtenPaths.join(', ')}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (releaseFailure) {
    console.error(`release: ${releaseFailure.message}\nusage: npm run release -- <X.Y.Z> | npm run release -- --scan`);
    process.exitCode = 1;
  }
}
