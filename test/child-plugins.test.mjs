import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isChildPluginEnabled, isChildPluginInstalled, readEffectiveChildPluginValue, readRepoChildPluginValue, isModulePluginEnabled, claudeConfigDirectory,
} from '../src/core/child-plugins.mjs';
import { runHookEvent } from '../src/core/dispatcher.mjs';
import { createTemporaryProject, enableChildPlugin } from './helpers.mjs';

function writeJson(filePath, jsonValue) {
  mkdirSync(join(filePath, '..'), { recursive: true });
  writeFileSync(filePath, JSON.stringify(jsonValue));
}

function createHome() {
  return mkdtempSync(join(tmpdir(), 'ai1-home-'));
}

function installChild(homeDirectory, pluginEntry = { scope: 'user', installPath: '/cache/ai1/ai1-design/1.0.0' }) {
  writeJson(join(homeDirectory, '.claude', 'plugins', 'installed_plugins.json'), { version: 2, plugins: { 'ai1-design@ai1': [pluginEntry] } });
}

test('child plugin value: local over project over user, any marketplace name', () => {
  const projectRoot = createTemporaryProject();
  const homeDirectory = createHome();
  const pathOptions = { environment: {}, homeDirectory };
  assert.equal(readEffectiveChildPluginValue('ai1-design', projectRoot, pathOptions), undefined, 'nothing anywhere');
  writeJson(join(homeDirectory, '.claude', 'settings.json'), { enabledPlugins: { 'ai1-design@ai1': false } });
  assert.equal(readEffectiveChildPluginValue('ai1-design', projectRoot, pathOptions), false, 'user value');
  assert.equal(readRepoChildPluginValue('ai1-design', projectRoot), undefined, 'a user value is not the repo\'s');
  writeJson(join(projectRoot, '.claude', 'settings.json'), { enabledPlugins: { 'ai1-design@other-market': true } });
  assert.equal(readEffectiveChildPluginValue('ai1-design', projectRoot, pathOptions), true, 'project over user');
  writeJson(join(projectRoot, '.claude', 'settings.local.json'), { enabledPlugins: { 'ai1-design@ai1': false } });
  assert.equal(readEffectiveChildPluginValue('ai1-design', projectRoot, pathOptions), false, 'local over project');
  assert.equal(readRepoChildPluginValue('ai1-design', projectRoot), false);
});

test('child plugin installed: a user entry, or a project entry for this checkout only', () => {
  const projectRoot = createTemporaryProject();
  const homeDirectory = createHome();
  const pathOptions = { environment: {}, homeDirectory };
  assert.equal(isChildPluginInstalled('ai1-design', projectRoot, pathOptions), false, 'no installed_plugins.json');
  installChild(homeDirectory, { scope: 'project', projectPath: '/somewhere/else', installPath: '/x' });
  assert.equal(isChildPluginInstalled('ai1-design', projectRoot, pathOptions), false, 'installed for another project');
  installChild(homeDirectory, { scope: 'project', projectPath: projectRoot, installPath: '/x' });
  assert.equal(isChildPluginInstalled('ai1-design', projectRoot, pathOptions), true);
  installChild(homeDirectory);
  assert.equal(isChildPluginInstalled('ai1-design', projectRoot, pathOptions), true, 'user entry');
});

test('child plugin enabled needs both the true value and the install; CLAUDE_CONFIG_DIR is honoured', () => {
  const projectRoot = createTemporaryProject();
  const homeDirectory = createHome();
  writeJson(join(projectRoot, '.claude', 'settings.json'), { enabledPlugins: { 'ai1-design@ai1': true } });
  assert.equal(isChildPluginEnabled('ai1-design', projectRoot, { environment: {}, homeDirectory }), false, 'enabled but not installed');
  installChild(homeDirectory);
  assert.equal(isChildPluginEnabled('ai1-design', projectRoot, { environment: {}, homeDirectory }), true);

  const configDirectory = mkdtempSync(join(tmpdir(), 'ai1-claude-config-'));
  assert.equal(claudeConfigDirectory({ CLAUDE_CONFIG_DIR: configDirectory }, homeDirectory), configDirectory);
  assert.equal(isChildPluginEnabled('ai1-design', projectRoot, { environment: { CLAUDE_CONFIG_DIR: configDirectory }, homeDirectory }), false, 'the scratch config has no install');
});

test('a module without `plugin` always passes; a child module only where its child is on, cached per dispatch', () => {
  const projectRoot = createTemporaryProject();
  const pathOptions = { environment: {}, homeDirectory: createHome() };
  assert.equal(isModulePluginEnabled({ id: 'brief' }, projectRoot, pathOptions), true);
  const gateCache = new Map();
  assert.equal(isModulePluginEnabled({ id: 'design-brief', plugin: 'ai1-design' }, projectRoot, pathOptions, gateCache), false);
  assert.deepEqual([...gateCache.entries()], [['ai1-design', false]]);
  enableChildPlugin(pathOptions.homeDirectory);
  assert.equal(isModulePluginEnabled({ id: 'design-brief', plugin: 'ai1-design' }, projectRoot, pathOptions, gateCache), false, 'cached for this dispatch');
  assert.equal(isModulePluginEnabled({ id: 'design-brief', plugin: 'ai1-design' }, projectRoot, pathOptions), true, 'a new dispatch reads again');
});

// [child-plugin-design:S5] without the child enabled for the repo, its modules stay silent; with it, they speak.
test('design-brief and design-detect run only where ai1-design is enabled [child-plugin-design:S5]', () => {
  const projectRoot = createTemporaryProject({ version: 2, features: { okf: false } });
  writeFileSync(join(projectRoot, 'package.json'), JSON.stringify({ dependencies: { react: '^19.0.0' } }));
  mkdirSync(join(projectRoot, 'src'), { recursive: true });
  writeFileSync(join(projectRoot, 'src', 'App.tsx'), 'export const App = () => null;\n');
  const homeDirectory = createHome();
  const hookOptions = { environment: { CLAUDE_PLUGIN_DATA: mkdtempSync(join(tmpdir(), 'ai1-data-')) }, homeDirectory, reportInternalError: (errorMessage) => { throw new Error(errorMessage); } };
  writeFileSync(join(projectRoot, 'styles.css'), '.title { font-size: 9px; }\n');
  const editPayload = (sessionId) => ({ session_id: sessionId, cwd: projectRoot, tool_name: 'Edit', tool_input: { file_path: join(projectRoot, 'styles.css'), old_string: 'x', new_string: '.title { font-size: 9px; }' } });
  const startContext = () => runHookEvent('SessionStart', { session_id: 'gate', cwd: projectRoot, source: 'startup' }, hookOptions)?.hookSpecificOutput?.additionalContext || '';

  assert.doesNotMatch(startContext(), /Design: UI in this repo comes from its own context/, 'design-brief silent without the child');
  assert.equal(runHookEvent('PostToolUse', editPayload('gate-off'), hookOptions), null, 'design-detect silent without the child');

  enableChildPlugin(homeDirectory);
  assert.match(startContext(), /Design: UI in this repo comes from its own context/, 'design-brief speaks with the child on');
  assert.match(runHookEvent('PostToolUse', editPayload('gate-on'), hookOptions)?.hookSpecificOutput?.additionalContext || '', /tiny-text/);

  writeJson(join(projectRoot, '.claude', 'settings.local.json'), { enabledPlugins: { 'ai1-design@ai1': false } });
  assert.doesNotMatch(startContext(), /Design: UI in this repo comes from its own context/, 'switched off for this repo by the person');
});
