// Child plugins: plugins of the ai1 marketplace that hold the skills of a group of features (today
// `ai1-design`: design and storyboard). The person switches one on per repo; Claude Code then lists its
// skills there and nowhere else. Their hook modules live in this plugin, marked `plugin: '<child>'` in
// MODULE_INDEX, and run only where that child is enabled and installed, so the child is the one switch
// for its skills and its hooks. Read from Claude Code's own settings, local over project over user
// (`enabledPlugins`), and its `installed_plugins.json`: anything unreadable means "not enabled".

import { homedir } from 'node:os';
import { join } from 'node:path';
import { readJsonFileIfValid } from './json-file.mjs';
import { localSettingsPathFor } from './plugin-overlaps.mjs';
import { findMainCheckout } from './project-roots.mjs';

export const DESIGN_CHILD_PLUGIN = 'ai1-design';

export const CHILD_PLUGINS = {
  [DESIGN_CHILD_PLUGIN]: { features: ['design', 'storyboard'] },
};

export const PARENT_PLUGIN = 'ai1';

// The plugin that ships a feature's skills: its child plugin, else the parent.
export function pluginOfFeature(featureId) {
  return Object.keys(CHILD_PLUGINS).find((childName) => CHILD_PLUGINS[childName].features.includes(featureId)) || PARENT_PLUGIN;
}

// Claude Code's config folder: CLAUDE_CONFIG_DIR, else ~/.claude.
export function claudeConfigDirectory(environment = process.env, homeDirectory = homedir()) {
  return environment.CLAUDE_CONFIG_DIR || join(homeDirectory || homedir(), '.claude');
}

// Whether a plugin id (`name@marketplace`) is the given child of any marketplace.
export function isChildPluginId(pluginId, childName) {
  return typeof pluginId === 'string' && pluginId.startsWith(`${childName}@`);
}

// The child's value (true, false or undefined) in one enabledPlugins object.
function childValueIn(enabledPlugins, childName) {
  if (!enabledPlugins || typeof enabledPlugins !== 'object') return undefined;
  const childKey = Object.keys(enabledPlugins).find((pluginId) => isChildPluginId(pluginId, childName));
  return childKey === undefined ? undefined : enabledPlugins[childKey];
}

function repoSettingsPaths(checkoutRoot) {
  return [join(checkoutRoot, '.claude', 'settings.json'), join(checkoutRoot, '.claude', 'settings.local.json'), localSettingsPathFor(checkoutRoot)];
}

// The child's value set by the repo itself (its committed settings or the person's local ones), the
// last source winning; undefined when the repo says nothing. A user-level value never counts here.
export function readRepoChildPluginValue(childName, checkoutRoot) {
  let childValue;
  for (const settingsPath of [...new Set(repoSettingsPaths(checkoutRoot))]) {
    const sourceValue = childValueIn(readJsonFileIfValid(settingsPath)?.enabledPlugins, childName);
    if (sourceValue !== undefined) childValue = sourceValue;
  }
  return childValue;
}

// The child's effective value for this checkout, as Claude Code merges it: local over project over user.
export function readEffectiveChildPluginValue(childName, checkoutRoot, { environment = process.env, homeDirectory } = {}) {
  const repoValue = readRepoChildPluginValue(childName, checkoutRoot);
  if (repoValue !== undefined) return repoValue;
  return childValueIn(readJsonFileIfValid(join(claudeConfigDirectory(environment, homeDirectory), 'settings.json'))?.enabledPlugins, childName);
}

function readInstalledPluginEntries({ environment = process.env, homeDirectory } = {}) {
  const installedPlugins = readJsonFileIfValid(join(claudeConfigDirectory(environment, homeDirectory), 'plugins', 'installed_plugins.json'));
  return installedPlugins && typeof installedPlugins.plugins === 'object' ? installedPlugins.plugins : null;
}

// Whether Claude Code lists the child as installed anywhere (any scope, any project).
export function isChildPluginListed(childName, pathOptions = {}) {
  const entriesById = readInstalledPluginEntries(pathOptions);
  return Boolean(entriesById) && Object.keys(entriesById).some((pluginId) => isChildPluginId(pluginId, childName));
}

// Whether Claude Code has the child installed for this checkout: a user entry, or a project entry for
// its main checkout.
export function isChildPluginInstalled(childName, checkoutRoot, pathOptions = {}) {
  const entriesById = readInstalledPluginEntries(pathOptions);
  if (!entriesById) return false;
  const mainCheckout = findMainCheckout(checkoutRoot).replace(/[\\/]+$/, '').toLowerCase();
  return Object.entries(entriesById).some(([pluginId, pluginEntries]) => isChildPluginId(pluginId, childName) && Array.isArray(pluginEntries)
    && pluginEntries.some((pluginEntry) => pluginEntry?.scope === 'user'
      || (pluginEntry?.scope === 'project' && typeof pluginEntry.projectPath === 'string' && join(pluginEntry.projectPath).replace(/[\\/]+$/, '').toLowerCase() === mainCheckout)));
}

export function isChildPluginEnabled(childName, checkoutRoot, pathOptions = {}) {
  return readEffectiveChildPluginValue(childName, checkoutRoot, pathOptions) === true && isChildPluginInstalled(childName, checkoutRoot, pathOptions);
}

// A module with no `plugin` always passes; a child's module only where that child is enabled. Answers
// are cached per child for one dispatch (`gateCache`, a Map).
export function isModulePluginEnabled(moduleDefinition, checkoutRoot, pathOptions = {}, gateCache = new Map()) {
  const childName = moduleDefinition.plugin;
  if (!childName) return true;
  if (!gateCache.has(childName)) gateCache.set(childName, isChildPluginEnabled(childName, checkoutRoot, pathOptions));
  return gateCache.get(childName);
}
