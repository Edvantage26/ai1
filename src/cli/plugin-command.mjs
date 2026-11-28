// `ai1 plugin enable|disable design`: switches the ai1-design child plugin on for this repo, or declines it.
// enable: installs it once for the person (`claude plugin install --scope user`) when Claude Code does
// not list it, keeps it off in their other repos (`claude plugin disable --scope user`, a user-level
// `false`), writes `true` in the repo's committed .claude/settings.json (the team gets it, like ai1
// itself), drops a `false` the person left in the local settings, and writes the launcher its skills
// use. disable: a `false` in the person's .claude/settings.local.json, which also ends the offer
// (child-plugin-offer). Never `--scope project`. Without a working `claude`, prints what to run.

import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { readJsonFileIfValid, writeJsonFile } from '../core/json-file.mjs';
import { claudeConfigDirectory, DESIGN_CHILD_PLUGIN, isChildPluginId, isChildPluginListed } from '../core/child-plugins.mjs';
import { localSettingsPathFor } from '../core/plugin-overlaps.mjs';
import { installChildLauncher } from '../core/stable-launcher.mjs';

export const PLUGIN_USAGE = 'ai1 plugin enable design | ai1 plugin disable design';

const CHILD_BY_ALIAS = { design: DESIGN_CHILD_PLUGIN };
const DEFAULT_MARKETPLACE = 'ai1';
const CLAUDE_TIMEOUT_MILLISECONDS = 180000;

// The marketplace ai1 was installed from: `.../cache/<marketplace>/ai1/<version>`, else `ai1`.
export function marketplaceOfPluginRoot(pluginRoot) {
  if (!pluginRoot) return DEFAULT_MARKETPLACE;
  const pluginFolder = dirname(pluginRoot);
  const cacheFolder = dirname(dirname(pluginFolder));
  return basename(pluginFolder) === 'ai1' && basename(cacheFolder) === 'cache' ? basename(dirname(pluginFolder)) : DEFAULT_MARKETPLACE;
}

function runClaudeCli(claudeArguments) {
  // On Windows `claude` is often a .cmd shim, which only a shell resolves; the arguments are fixed words.
  const claudeRun = spawnSync('claude', claudeArguments, { encoding: 'utf8', timeout: CLAUDE_TIMEOUT_MILLISECONDS, shell: process.platform === 'win32' });
  return { ok: claudeRun.status === 0, output: `${claudeRun.stdout || ''}${claudeRun.stderr || ''}${claudeRun.error ? claudeRun.error.message : ''}`.trim() };
}

// enabledPlugins of a settings file with the child's keys (any marketplace) replaced by one value, or
// removed when value is undefined. Writes only when something changes; returns whether it did.
function setChildValue(settingsPath, childName, pluginId, childValue) {
  const settings = readJsonFileIfValid(settingsPath) ?? {};
  const otherPlugins = Object.fromEntries(Object.entries(settings.enabledPlugins ?? {}).filter(([candidateId]) => !isChildPluginId(candidateId, childName)));
  const enabledPlugins = childValue === undefined ? otherPlugins : { ...otherPlugins, [pluginId]: childValue };
  if (JSON.stringify(enabledPlugins) === JSON.stringify(settings.enabledPlugins ?? {})) return false;
  const updatedSettings = { ...settings, enabledPlugins };
  if (!Object.keys(enabledPlugins).length) delete updatedSettings.enabledPlugins;
  mkdirSync(dirname(settingsPath), { recursive: true });
  writeJsonFile(settingsPath, updatedSettings);
  return true;
}

function enableChildPlugin(repoRoot, childName, pluginId, { environment, homeDirectory, runClaude }) {
  const outputLines = [];
  if (!isChildPluginListed(childName, { environment, homeDirectory })) {
    const installRun = runClaude(['plugin', 'install', pluginId, '--scope', 'user']);
    if (!installRun.ok) {
      return {
        exitCode: 1,
        output: [`ai1: could not install ${pluginId}${installRun.output ? `: ${installRun.output}` : ''}`, 'Run it yourself, then this command again:', `  claude plugin install ${pluginId} --scope user`].join('\n'),
      };
    }
    outputLines.push(`installed ${pluginId} for you (user scope)`);
  }
  const userSettings = readJsonFileIfValid(join(claudeConfigDirectory(environment, homeDirectory), 'settings.json'));
  if (userSettings?.enabledPlugins?.[pluginId] !== false) {
    const disableRun = runClaude(['plugin', 'disable', pluginId, '--scope', 'user']);
    outputLines.push(disableRun.ok
      ? `kept it off in your other repos (false in your user settings)`
      : `warning: could not keep it off in your other repos; run \`claude plugin disable ${pluginId} --scope user\``);
  }
  setChildValue(join(repoRoot, '.claude', 'settings.json'), childName, pluginId, true);
  outputLines.push(`switched it on for this repo: .claude/settings.json (commit it so the team gets it)`);
  if (setChildValue(localSettingsPathFor(repoRoot), childName, pluginId, undefined)) outputLines.push('dropped your earlier "no" from .claude/settings.local.json');
  if (environment.AI1_PLUGIN_ROOT && environment.AI1_PLUGIN_DATA) {
    try {
      installChildLauncher(environment.AI1_PLUGIN_ROOT, environment.AI1_PLUGIN_DATA, childName);
    } catch {
      // The next session start writes it.
    }
  }
  outputLines.push('Run /reload-plugins to load it in this session.');
  return { exitCode: 0, output: outputLines.join('\n') };
}

function disableChildPlugin(repoRoot, childName, pluginId) {
  const localSettingsPath = localSettingsPathFor(repoRoot);
  setChildValue(localSettingsPath, childName, pluginId, false);
  return { exitCode: 0, output: `${pluginId} is off for you in this repo (.claude/settings.local.json) and will not be offered here again. To switch it on later: ai1 plugin enable ${Object.keys(CHILD_BY_ALIAS).find((alias) => CHILD_BY_ALIAS[alias] === childName)}` };
}

export function runPluginCommand(repoRoot, commandArguments, { environment = process.env, homeDirectory, runClaude = runClaudeCli } = {}) {
  const [subcommandName, childAlias] = commandArguments;
  const childName = CHILD_BY_ALIAS[childAlias];
  if (!['enable', 'disable'].includes(subcommandName) || !childName) return { exitCode: 1, output: `usage: ${PLUGIN_USAGE}` };
  const pluginId = `${childName}@${marketplaceOfPluginRoot(environment.AI1_PLUGIN_ROOT || environment.CLAUDE_PLUGIN_ROOT)}`;
  return subcommandName === 'enable'
    ? enableChildPlugin(repoRoot, childName, pluginId, { environment, homeDirectory, runClaude })
    : disableChildPlugin(repoRoot, childName, pluginId);
}
