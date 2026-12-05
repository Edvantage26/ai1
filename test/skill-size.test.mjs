// After compaction Claude Code re-attaches an invoked skill cut at 20,000 characters, so a longer
// SKILL.md silently loses its last rules (Superpowers measured a lost fix cap this way). See
// .ai1/okf/decisions/prior-art.md (Superpowers deep review).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const MAX_SKILL_CHARACTERS = 20_000;
const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));

function listSkillFiles(skillsDirectory) {
  return readdirSync(skillsDirectory)
    .map((folderName) => join(skillsDirectory, folderName, 'SKILL.md'))
    .filter((skillFilePath) => existsSync(skillFilePath));
}

test('every SKILL.md stays under the 20,000 characters Claude Code keeps after compaction', () => {
  const skillFiles = [join(repositoryRoot, 'skills'), join(repositoryRoot, '.claude', 'skills')].flatMap(listSkillFiles);
  assert.ok(skillFiles.length > 0);
  for (const skillFilePath of skillFiles) {
    const characterCount = readFileSync(skillFilePath, 'utf8').length;
    assert.ok(characterCount < MAX_SKILL_CHARACTERS, `${skillFilePath} has ${characterCount} characters; move detail to a file next to it`);
  }
});
