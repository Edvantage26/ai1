import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPluginCommand, marketplaceOfPluginRoot } from '../src/cli/plugin-command.mjs';
import { readEffectiveChildPluginValue } from '../src/core/child-plugins.mjs';
import { createTemporaryProject } from './helpers.mjs';

const readJson = (filePath) => JSON.parse(readFileSync(filePath, 'utf8'));

function writeJson(filePath, jsonValue) {
  mkdirSync(join(filePath, '..'), { recursive: true });
  writeFileSync(filePath, JSON.stringify(jsonValue));
}

// A stand-in for the `claude` CLI: records the calls and does what Claude Code would to its files.
function createFakeClaude(claudeConfig, { failInstall = false } = {}) {
  const claudeCalls = [];
  const runClaude = (claudeArguments) => {
    claudeCalls.push(claudeArguments.join(' '));
    const [, actionName, pluginId] = claudeArguments;
    if (actionName === 'install') {
      if (failInstall) return { ok: false, output: 'network down' };
      writeJson(join(claudeConfig, 'plugins', 'installed_plugins.json'), { version: 2, plugins: { [pluginId]: [{ scope: 'user', installPath: '/cache/x' }] } });
      const userSettings = existsSync(join(claudeConfig, 'settings.json')) ? readJson(join(claudeConfig, 'settings.json')) : {};
      writeJson(join(claudeConfig, 'settings.json'), { ...userSettings, enabledPlugins: { ...userSettings.enabledPlugins, [pluginId]: true } });
    }
    if (actionName === 'disable') {
      const userSettings = readJson(join(claudeConfig, 'settings.json'));
      writeJson(join(claudeConfig, 'settings.json'), { ...userSettings, enabledPlugins: { ...userSettings.enabledPlugins, [pluginId]: false } });
    }
    return { ok: true, output: '' };
  };
  return { claudeCalls, runClaude };
}

test('the marketplace comes from the cache path ai1 runs from, else ai1', () => {
  assert.equal(marketplaceOfPluginRoot(join('/home', 'p', '.claude', 'plugins', 'cache', 'my-market', 'ai1', '0.70.0')), 'my-market');
  assert.equal(marketplaceOfPluginRoot('/work/ai1'), 'ai1');
  assert.equal(marketplaceOfPluginRoot(undefined), 'ai1');
});

// [child-plugin-design:S3] enable: installed once for the person, false at user level, true in the repo, launcher written.
test('ai1 plugin enable design installs it once, keeps it off elsewhere and switches it on here [child-plugin-design:S3]', () => {
  const projectRoot = createTemporaryProject({ version: 2 });
  const otherProject = createTemporaryProject({ version: 2 });
  const claudeConfig = mkdtempSync(join(tmpdir(), 'ai1-claude-config-'));
  const dataRoot = mkdtempSync(join(tmpdir(), 'ai1-plugin-data-'));
  const environment = { CLAUDE_CONFIG_DIR: claudeConfig, AI1_PLUGIN_ROOT: fileURLToPath(new URL('..', import.meta.url)), AI1_PLUGIN_DATA: join(dataRoot, 'ai1-ai1') };
  writeJson(join(projectRoot, '.claude', 'settings.local.json'), { enabledPlugins: { 'ai1-design@ai1': false } });
  const fakeClaude = createFakeClaude(claudeConfig);

  const enableResult = runPluginCommand(projectRoot, ['enable', 'design'], { environment, runClaude: fakeClaude.runClaude });
  assert.equal(enableResult.exitCode, 0, enableResult.output);
  assert.deepEqual(fakeClaude.claudeCalls, ['plugin install ai1-design@ai1 --scope user', 'plugin disable ai1-design@ai1 --scope user']);
  assert.equal(readJson(join(projectRoot, '.claude', 'settings.json')).enabledPlugins['ai1-design@ai1'], true);
  assert.equal(readJson(join(claudeConfig, 'settings.json')).enabledPlugins['ai1-design@ai1'], false);
  assert.equal(readJson(join(projectRoot, '.claude', 'settings.local.json')).enabledPlugins, undefined, 'the earlier "no" is gone');
  assert.match(enableResult.output, /Run \/reload-plugins to load it in this session\./);
  assert.ok(existsSync(join(dataRoot, 'ai1-design-ai1', 'bin', 'ai1')), 'its skills find ai1 in this very session');
  assert.equal(readEffectiveChildPluginValue('ai1-design', projectRoot, { environment }), true);
  assert.equal(readEffectiveChildPluginValue('ai1-design', otherProject, { environment }), false, 'off in another repo');

  const secondRun = createFakeClaude(claudeConfig);
  assert.equal(runPluginCommand(otherProject, ['enable', 'design'], { environment, runClaude: secondRun.runClaude }).exitCode, 0);
  assert.deepEqual(secondRun.claudeCalls, [], 'installed and off at user level already: no claude calls');
});

test('ai1 plugin enable design without a working claude prints what to run and writes nothing', () => {
  const projectRoot = createTemporaryProject({ version: 2 });
  const claudeConfig = mkdtempSync(join(tmpdir(), 'ai1-claude-config-'));
  const failingClaude = createFakeClaude(claudeConfig, { failInstall: true });
  const enableResult = runPluginCommand(projectRoot, ['enable', 'design'], { environment: { CLAUDE_CONFIG_DIR: claudeConfig }, runClaude: failingClaude.runClaude });
  assert.equal(enableResult.exitCode, 1);
  assert.match(enableResult.output, /claude plugin install ai1-design@ai1 --scope user/);
  assert.ok(!existsSync(join(projectRoot, '.claude', 'settings.json')));
});

// [child-plugin-design:S4] disable: the person's local false, not the team's settings.
test('ai1 plugin disable design writes a false in the local settings only [child-plugin-design:S4]', () => {
  const projectRoot = createTemporaryProject({ version: 2 });
  writeJson(join(projectRoot, '.claude', 'settings.json'), { enabledPlugins: { 'ai1@ai1': true } });
  const disableResult = runPluginCommand(projectRoot, ['disable', 'design'], { environment: {} });
  assert.equal(disableResult.exitCode, 0);
  assert.deepEqual(readJson(join(projectRoot, '.claude', 'settings.local.json')).enabledPlugins, { 'ai1-design@ai1': false });
  assert.deepEqual(readJson(join(projectRoot, '.claude', 'settings.json')).enabledPlugins, { 'ai1@ai1': true }, 'the team\'s file is untouched');
  assert.match(disableResult.output, /will not be offered here again/);
  assert.equal(runPluginCommand(projectRoot, ['enable', 'nope'], { environment: {} }).exitCode, 1);
});
