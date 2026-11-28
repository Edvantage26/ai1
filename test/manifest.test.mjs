import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHILD_PLUGINS } from '../src/core/child-plugins.mjs';

const readJson = (relativePath) => JSON.parse(readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8'));

test('plugin, marketplace, package and knowledge overview versions are in sync', () => {
  const pluginVersion = readJson('.claude-plugin/plugin.json').version;
  assert.equal(readJson('.claude-plugin/marketplace.json').metadata.version, pluginVersion);
  assert.equal(readJson('package.json').version, pluginVersion);
  // Each child plugin is released with ai1: same version, listed in the marketplace, depending on ai1.
  const marketplacePlugins = readJson('.claude-plugin/marketplace.json').plugins;
  for (const childName of Object.keys(CHILD_PLUGINS)) {
    const childManifest = readJson(`plugins/${childName}/.claude-plugin/plugin.json`);
    assert.equal(childManifest.version, pluginVersion, `plugins/${childName}/.claude-plugin/plugin.json version`);
    assert.deepEqual(childManifest.dependencies, ['ai1'], `${childName} depends on ai1`);
    assert.equal(marketplacePlugins.find((marketplacePlugin) => marketplacePlugin.name === childName)?.source, `./plugins/${childName}`, `${childName} in marketplace.json`);
  }
  // The overview's status line is what the next session reads as the current version.
  const overviewText = readFileSync(new URL('../.ai1/okf/overview.md', import.meta.url), 'utf8');
  assert.match(overviewText, new RegExp(`^v${pluginVersion.replace(/\./g, '\\.')} \\(\\d{4}-\\d{2}-\\d{2}\\)\\.`, 'm'), `.ai1/okf/overview.md: its status line must start "v${pluginVersion} (<date>)."`);
});

test('every hook command points to the single entrypoint with a known event', () => {
  const hooksConfig = readJson('hooks/hooks.json').hooks;
  for (const [eventName, matcherGroups] of Object.entries(hooksConfig)) {
    for (const hookCommand of matcherGroups.flatMap((matcherGroup) => matcherGroup.hooks)) {
      assert.equal(hookCommand.command, `node "\${CLAUDE_PLUGIN_ROOT}/bin/ai1-hook.mjs" ${eventName}`);
    }
  }
  assert.ok(existsSync(fileURLToPath(new URL('../bin/ai1-hook.mjs', import.meta.url))));
});

test('the OKF toolkit ships without the backfill skill, its agents or Python [okf-node:S5]', () => {
  const repoPath = (relativePath) => fileURLToPath(new URL(`../${relativePath}`, import.meta.url));
  assert.equal(existsSync(repoPath('skills/okf-backfill-from-history')), false);
  assert.equal(existsSync(repoPath('agents')), false);
  assert.doesNotMatch(readJson('package.json').scripts.test, /python/);
  assert.equal(existsSync(repoPath('vendor/yaml')), false);
  assert.match(readFileSync(repoPath('skills/okf-maintain-knowledge/reference/sources.md'), 'utf8'), /git log --oneline --no-merges/);
});
