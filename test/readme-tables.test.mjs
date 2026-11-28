import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KNOWN_MODULE_IDS, MODULE_INDEX } from '../src/core/module-index.mjs';
import { KNOWN_FEATURE_IDS } from '../src/core/features.mjs';
import { HOOK_README_INDEX, FEATURE_GROUP_INDEX, SKILL_ORIGIN_INDEX } from '../src/core/readme-index.mjs';
import { groupByFeature, groupSkillFolders, listSkillFolders, renderOrigin, renderReadmeTables, replaceReadmeTable, summarizeSkillDescription, tableMarkers } from '../scripts/readme-tables.mjs';

// Not import.meta.dirname: it needs Node 20.11, and CI runs Node 18 too.
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

function assertSourcesHaveNameAndUrl(entryName, origin) {
  for (const originSource of [...origin.importedFrom, ...origin.basedOn]) {
    assert.ok(originSource.name && /^https:\/\//.test(originSource.url), `${entryName}: every source has a name and an https url`);
  }
}

test('every skill folder has an origin entry, and every entry a skill folder', () => {
  const skillFolders = listSkillFolders(REPO_ROOT);
  assert.deepEqual(skillFolders.filter((skillFolder) => !SKILL_ORIGIN_INDEX[skillFolder]), [], 'add the skill to src/core/readme-index.mjs');
  assert.deepEqual(Object.keys(SKILL_ORIGIN_INDEX).filter((skillFolder) => !skillFolders.includes(skillFolder)), []);
  for (const [skillFolder, skillOrigin] of Object.entries(SKILL_ORIGIN_INDEX)) assertSourcesHaveNameAndUrl(skillFolder, skillOrigin);
});

test('every skill is in exactly one README group, groups in order and a feature with no group fails', () => {
  const skillFolders = listSkillFolders(REPO_ROOT);
  const groupedFolders = groupSkillFolders(skillFolders).flatMap(({ skillFolders: groupFolders }) => groupFolders);
  assert.deepEqual([...groupedFolders].sort(), skillFolders);
  const allGroupFeatures = FEATURE_GROUP_INDEX.flatMap(({ features }) => features);
  assert.equal(new Set(allGroupFeatures).size, allGroupFeatures.length, 'a feature in two groups');
  assert.deepEqual(groupSkillFolders(['okf-a', 'core-b']).map(({ title }) => title), [FEATURE_GROUP_INDEX[0].title, FEATURE_GROUP_INDEX[1].title]);
  assert.throws(() => groupSkillFolders(['nofeature-thing']), /no group in FEATURE_GROUP_INDEX/);
});

test('hooks use the same groups: every module in one group, every feature of the plugin has a group', () => {
  const groupedModuleIds = groupByFeature(MODULE_INDEX, (moduleEntry) => moduleEntry.feature, (moduleEntry) => moduleEntry.id)
    .flatMap(({ items }) => items.map((moduleEntry) => moduleEntry.id));
  assert.deepEqual([...groupedModuleIds].sort(), [...KNOWN_MODULE_IDS].sort());
  const allGroupFeatures = FEATURE_GROUP_INDEX.flatMap(({ features }) => features);
  assert.deepEqual(KNOWN_FEATURE_IDS.filter((featureId) => !allGroupFeatures.includes(featureId)), [], 'a feature with no group in FEATURE_GROUP_INDEX');
  assert.throws(() => groupByFeature([{ id: 'x', feature: 'nope' }], (moduleEntry) => moduleEntry.feature, (moduleEntry) => `module ${moduleEntry.id}`), /module x: feature nope has no group/);
});

test('watches and routines skills are gone and messages sits with the okf skills [retire-watches-routines:S4]', () => {
  const skillFolders = listSkillFolders(REPO_ROOT);
  assert.deepEqual(skillFolders.filter((skillFolder) => /^(watches|routines)-/.test(skillFolder)), []);
  const messagesGroup = groupSkillFolders(skillFolders).find(({ skillFolders: groupFolders }) => groupFolders.includes('messages-draft-message'));
  assert.ok(messagesGroup.skillFolders.includes('okf-maintain-knowledge'), `messages is in "${messagesGroup.title}" with the okf skills`);
  const readmeText = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8');
  assert.doesNotMatch(readmeText, /\| `(watches|routines)` \|/);
});

test('every hook module has a README entry with a description, and every entry a module', () => {
  assert.deepEqual(KNOWN_MODULE_IDS.filter((moduleId) => !HOOK_README_INDEX[moduleId]), [], 'add the module to HOOK_README_INDEX in src/core/readme-index.mjs');
  assert.deepEqual(Object.keys(HOOK_README_INDEX).filter((moduleId) => !KNOWN_MODULE_IDS.includes(moduleId)), []);
  for (const [moduleId, hookEntry] of Object.entries(HOOK_README_INDEX)) {
    assert.ok(hookEntry.description, `${moduleId}: a description`);
    assertSourcesHaveNameAndUrl(moduleId, hookEntry);
  }
});

test('the skills table of README.md and the hooks table of docs/reference.md are up to date (npm run readme-tables)', () => {
  // A Windows checkout may have CRLF line endings; the generated tables have LF.
  const readDocument = (documentPath) => readFileSync(join(REPO_ROOT, documentPath), 'utf8').replace(/\r\n/g, '\n');
  for (const { documentPath, currentText, updatedText } of renderReadmeTables(REPO_ROOT, readDocument)) {
    assert.equal(updatedText, currentText, `${documentPath} is out of date: run npm run readme-tables`);
  }
});

test('the summary is the first sentence of the description, without the feature prefix', () => {
  assert.equal(summarizeSkillDescription('Later — Note it down (called by number, "later 0003"). Use when the person asks.'), 'Note it down (called by number, "later 0003").');
  assert.equal(summarizeSkillDescription('OKF — Check a bundle\n  against the v0.2 spec (§11). Use when asked.'), 'Check a bundle against the v0.2 spec (§11).');
  assert.equal(summarizeSkillDescription('Core — No sentence end'), 'No sentence end');
});

test('the origin cell: written in ai1, imported from, based on', () => {
  const source = { name: 'Example', url: 'https://example.com' };
  assert.equal(renderOrigin({ importedFrom: [], basedOn: [] }), 'Written in ai1');
  assert.equal(renderOrigin({ importedFrom: [{ ...source, license: 'MIT', what: 'the skill' }], basedOn: [{ ...source, what: 'its method' }] }),
    'Imported from [Example](https://example.com) (MIT; the skill); based on [Example](https://example.com) (its method)');
  assert.equal(renderOrigin({ importedFrom: [], basedOn: [source] }), 'Based on [Example](https://example.com)');
});

test('replacing a table keeps the text around its markers and needs both markers', () => {
  const { startMarker, endMarker } = tableMarkers('hooks');
  const readmeText = `intro\n${startMarker}\nold\n${endMarker}\noutro\n`;
  assert.equal(replaceReadmeTable(readmeText, 'hooks', 'new'), `intro\n${startMarker}\nnew\n${endMarker}\noutro\n`);
  assert.throws(() => replaceReadmeTable('no markers', 'hooks', 'new'), /hooks table markers/);
});
