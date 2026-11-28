// Where the skills of ai1 and of its child plugins live in this repository: `skills/<skill>/` for the
// parent and `plugins/<child>/skills/<skill>/` for each child (src/core/child-plugins.mjs). The parent's
// install carries the whole repository, children included, so the CLI finds every skill from its root.

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARENT_PLUGIN } from './child-plugins.mjs';

export const AI1_REPOSITORY_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function listDirectoryNames(directoryPath) {
  if (!existsSync(directoryPath)) return [];
  return readdirSync(directoryPath, { withFileTypes: true }).filter((directoryEntry) => directoryEntry.isDirectory()).map((directoryEntry) => directoryEntry.name);
}

// [{ skillFolder, skillDirectory, pluginName }] of every skill, sorted by folder.
export function listPluginSkills(repositoryRoot = AI1_REPOSITORY_ROOT) {
  const parentSkills = listDirectoryNames(join(repositoryRoot, 'skills'))
    .map((skillFolder) => ({ skillFolder, skillDirectory: join(repositoryRoot, 'skills', skillFolder), pluginName: PARENT_PLUGIN }));
  const childSkills = listDirectoryNames(join(repositoryRoot, 'plugins')).flatMap((pluginName) => listDirectoryNames(join(repositoryRoot, 'plugins', pluginName, 'skills'))
    .map((skillFolder) => ({ skillFolder, skillDirectory: join(repositoryRoot, 'plugins', pluginName, 'skills', skillFolder), pluginName })));
  return [...parentSkills, ...childSkills].sort((firstSkill, secondSkill) => firstSkill.skillFolder.localeCompare(secondSkill.skillFolder));
}

// The SKILL.md of one skill, wherever it lives; null when there is none.
export function findSkillFile(skillFolder, repositoryRoot = AI1_REPOSITORY_ROOT) {
  const pluginSkill = listPluginSkills(repositoryRoot).find((candidateSkill) => candidateSkill.skillFolder === skillFolder);
  return pluginSkill ? join(pluginSkill.skillDirectory, 'SKILL.md') : null;
}
