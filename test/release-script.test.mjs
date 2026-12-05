// scripts/release.mjs: the version bump in the four places a release moves, and the scan for private
// text before tagging.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bumpReleaseVersion, readCurrentVersion, scanForPrivateText } from '../scripts/release.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

// A copy of the four release files of this repo in a temporary folder.
function copyReleaseFiles() {
  const copyRoot = mkdtempSync(join(tmpdir(), 'ai1-release-'));
  for (const relativePath of [join('.claude-plugin', 'plugin.json'), join('.claude-plugin', 'marketplace.json'), 'package.json', join('.ai1', 'okf', 'overview.md')]) {
    mkdirSync(join(copyRoot, relativePath, '..'), { recursive: true });
    cpSync(join(REPO_ROOT, relativePath), join(copyRoot, relativePath));
  }
  return copyRoot;
}

function bumpPatchVersion(versionText) {
  const [major, minor, patch] = versionText.split('.').map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

test('release bump: writes the version in plugin.json, marketplace.json, package.json and the overview status line with its generated time', () => {
  const copyRoot = copyReleaseFiles();
  const newVersion = bumpPatchVersion(readCurrentVersion(copyRoot));
  const writtenPaths = bumpReleaseVersion(copyRoot, newVersion, { now: new Date('2027-01-02T03:04:05Z') });
  assert.deepEqual(writtenPaths, ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', 'package.json', '.ai1/okf/overview.md']);
  const readJson = (relativePath) => JSON.parse(readFileSync(join(copyRoot, relativePath), 'utf8'));
  assert.equal(readJson('.claude-plugin/plugin.json').version, newVersion);
  assert.equal(readJson('.claude-plugin/marketplace.json').metadata.version, newVersion);
  assert.equal(readJson('package.json').version, newVersion);
  assert.ok(readJson('package.json').scripts.release, 'the other fields are kept');
  const overviewText = readFileSync(join(copyRoot, '.ai1', 'okf', 'overview.md'), 'utf8');
  assert.match(overviewText, new RegExp(`^v${newVersion.replace(/\./g, '\\.')} \\(2027-01-02\\)\\. Per-repo`, 'm'));
  assert.match(overviewText, /^ {2}at: '2027-01-02T03:04:05Z'$/m);
});

test('release bump: a checkout with CRLF line ends (Windows) gets the generated time too', () => {
  const copyRoot = copyReleaseFiles();
  const overviewPath = join(copyRoot, '.ai1', 'okf', 'overview.md');
  writeFileSync(overviewPath, readFileSync(overviewPath, 'utf8').replace(/\r?\n/g, '\r\n'));
  bumpReleaseVersion(copyRoot, bumpPatchVersion(readCurrentVersion(copyRoot)), { now: new Date('2027-01-02T03:04:05Z') });
  assert.match(readFileSync(overviewPath, 'utf8'), /^ {2}at: '2027-01-02T03:04:05Z'\r$/m);
});

test('release bump: refuses a version that is malformed or not newer, and writes nothing', () => {
  const copyRoot = copyReleaseFiles();
  const currentVersion = readCurrentVersion(copyRoot);
  const pluginBefore = readFileSync(join(copyRoot, '.claude-plugin', 'plugin.json'), 'utf8');
  assert.throws(() => bumpReleaseVersion(copyRoot, 'v1.2'), /must look like 1\.2\.3/);
  assert.throws(() => bumpReleaseVersion(copyRoot, currentVersion), /is not newer than the current/);
  assert.throws(() => bumpReleaseVersion(copyRoot, '0.0.1'), /is not newer/);
  assert.equal(readFileSync(join(copyRoot, '.claude-plugin', 'plugin.json'), 'utf8'), pluginBefore);
});

test('release scan: finds machine paths, IPs and the person\'s local private words in tracked files, skipping licenses; untracked files are not read', () => {
  const repoRoot = mkdtempSync(join(tmpdir(), 'ai1-release-scan-'));
  execFileSync('git', ['-C', repoRoot, 'init', '-q']);
  writeFileSync(join(repoRoot, 'notes.md'), 'see /home/someone/project\nserver at 10.1.2.3\nall generic here\nAcme Corp is a client\n');
  writeFileSync(join(repoRoot, 'THIRD-PARTY.md'), 'copied from /home/upstream/repo\n');
  writeFileSync(join(repoRoot, 'untracked.md'), '/home/nobody\n');
  execFileSync('git', ['-C', repoRoot, 'add', 'notes.md', 'THIRD-PARTY.md']);
  assert.deepEqual(scanForPrivateText(repoRoot), ['notes.md:1:see /home/someone/project', 'notes.md:2:server at 10.1.2.3']);
  mkdirSync(join(repoRoot, '.ai1', 'local'), { recursive: true });
  writeFileSync(join(repoRoot, '.ai1', 'local', 'release-private-patterns.txt'), '# clients\nacme corp\n');
  assert.deepEqual(scanForPrivateText(repoRoot), ['notes.md:1:see /home/someone/project', 'notes.md:2:server at 10.1.2.3', 'notes.md:4:Acme Corp is a client']);
});
