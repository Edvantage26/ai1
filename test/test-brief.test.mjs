// The test feature: its brief (a hook), and the text of /ai1:test-plan-scenarios and its neighbours that
// carries each approved behaviour, as the other skill tests of ai1 do.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTemporaryProject } from './helpers.mjs';
import testBrief, { TEST_CUSTOMIZATION_PATH, DEFAULT_FLOWS_REGISTRY_PATH } from '../src/test/test-brief.mjs';
import { runSkillContextCommand } from '../src/cli/skill-context-command.mjs';

const readRepoFile = (relativePath) => readFileSync(fileURLToPath(new URL(`../${relativePath}`, import.meta.url)), 'utf8');
const SKILL_TEXT = readRepoFile('skills/test-plan-scenarios/SKILL.md');
const BLIND_AGENT_PATH = 'skills/design-review-usability/reference/blind-agent.md';

function writeProjectFile(projectRoot, relativePath, fileText) {
  mkdirSync(dirname(join(projectRoot, relativePath)), { recursive: true });
  writeFileSync(join(projectRoot, relativePath), fileText);
}

function runBrief(projectRoot, source = 'startup') {
  return testBrief.run({ hookInput: { source }, projectRoot, config: {} });
}

test('test-brief: one line naming the skill with the customization or the registry, nothing without them [pre-release-testing:S18]', () => {
  const emptyRoot = createTemporaryProject({ version: 2 });
  assert.equal(runBrief(emptyRoot).kind, 'allow');

  const customizedRoot = createTemporaryProject({ version: 2 });
  writeProjectFile(customizedRoot, TEST_CUSTOMIZATION_PATH, '- npm run test:integration\n');
  const briefText = runBrief(customizedRoot).text;
  assert.match(briefText, /\/ai1:test-plan-scenarios/);
  assert.equal(briefText.trim().split('\n').length, 1);

  const registryRoot = createTemporaryProject({ version: 2 });
  writeProjectFile(registryRoot, DEFAULT_FLOWS_REGISTRY_PATH, '```yaml\nflows: []\n```\n');
  assert.match(runBrief(registryRoot).text, /\/ai1:test-plan-scenarios/);
  assert.equal(runBrief(registryRoot, 'resume').kind, 'allow');

  // A registry under another name in the testing folder counts too; a testing concept without flows does not.
  const otherNameRoot = createTemporaryProject({ version: 2 });
  writeProjectFile(otherNameRoot, '.ai1/okf/testing/strategy.md', '# How we test\n');
  assert.equal(runBrief(otherNameRoot).kind, 'allow');
  writeProjectFile(otherNameRoot, '.ai1/okf/testing/critical-flows.md', '```yaml\nflows: []\n```\n');
  assert.match(runBrief(otherNameRoot).text, /\/ai1:test-plan-scenarios/);
});

test('the test customization reaches test-plan-scenarios and no verify skill [pre-release-testing:S14]', () => {
  const projectRoot = createTemporaryProject({ version: 2 });
  writeProjectFile(projectRoot, TEST_CUSTOMIZATION_PATH, '- Start the replica with `make replica`.\n');
  const homeDirectory = createTemporaryProject();
  const skillContextOf = (skillFolder) => {
    const printedTexts = [];
    runSkillContextCommand([skillFolder], { workingDirectory: projectRoot, environment: {}, homeDirectory, writeOutput: (printedText) => printedTexts.push(printedText) });
    return printedTexts.join('\n');
  };
  assert.match(skillContextOf('test-plan-scenarios'), /## ai1 customization[\s\S]*make replica/);
  for (const verifySkill of ['verify-debug-systematically', 'verify-evaluate-llm-prompts', 'verify-preflight-audit']) {
    assert.doesNotMatch(skillContextOf(verifySkill), /make replica/);
  }
});

test('both skills read the same blind-agent reference and pass no code, paths or hints [pre-release-testing:S15]', () => {
  assert.ok(existsSync(fileURLToPath(new URL(`../${BLIND_AGENT_PATH}`, import.meta.url))));
  const blindAgentText = readRepoFile(BLIND_AGENT_PATH);
  assert.match(blindAgentText, /## What it never gets[\s\S]*The code, the diff[\s\S]*any\s+hint/);
  assert.match(blindAgentText, /`## Users` section of the knowledge concept of type `Product`/);
  assert.match(blindAgentText, /\*\*synthetic\*\*/);
  assert.match(SKILL_TEXT, /\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/design-review-usability\/reference\/blind-agent\.md/);
  assert.match(readRepoFile('skills/design-review-usability/SKILL.md'), /`reference\/blind-agent\.md`/);
  assert.match(SKILL_TEXT, /\*\*do not read any code\*\*/);
  assert.match(SKILL_TEXT, /- The QA agent never reads the implementation/);
});

test('without a customization the skill first finds out how the project is tested, builds what is missing and writes it [pre-release-testing:S16]', () => {
  assert.match(SKILL_TEXT, /## 0\. Find out how this project is tested \(no customization yet, or it stopped working\)/);
  for (const piece of ['start the backend and the frontend', 'of each role', 'where emails end up', 'payments are\nsimulated', 'database is queried', '**isolated database**']) {
    assert.ok(SKILL_TEXT.includes(piece), piece);
  }
  assert.match(SKILL_TEXT, /\*\*What is missing, build it\*\*/);
  assert.match(SKILL_TEXT, /Write what you learned as the project's customization[\s\S]*each one checked, short\. With one that no longer works, fix the line that failed\./);
  assert.match(SKILL_TEXT, /- Never skip a test because it "cannot be set up": build what it needs\./);
  // A repo used to testing on its development database gets an isolated one; the development one only
  // as a last resort said before. Missing user profiles and the llm runner are covered too.
  assert.match(SKILL_TEXT, /build an isolated test database[\s\S]*?last resort[\s\S]*?said to the person before/);
  assert.match(SKILL_TEXT, /If the bundle has none, write that section/);
  assert.match(SKILL_TEXT, /`RUN_LLM_LEVEL=1`, without which they\s+skip \*\*visibly\*\*/);
});

test('the skill tells setup steps to exit 3 in catches, with a pytest and a JS example', () => {
  assert.match(SKILL_TEXT, /\*\*any setup step must exit 3 when it fails\*\*/);
  assert.match(SKILL_TEXT, /pytest: `bash -c '[^`]*\|\| exit 3; pytest/);
  assert.match(SKILL_TEXT, /a JS runner: `bash -c 'npm ci --silent \|\| exit 3; npx vitest run/);
  assert.match(SKILL_TEXT, /--fails-with/);
});

test('the proposal is one functional line per scenario with level, time and cost, nothing runs before the yes, and llm needs a budget [pre-release-testing:S17]', () => {
  assert.match(SKILL_TEXT, /## 1\. Propose what to test \(nothing runs yet\)[\s\S]*`ai1 test plan`/);
  assert.match(SKILL_TEXT, /one line per scenario: who you play and what they get done[\s\S]*with its level,\s+time and cost\. \*\*No clicks, no technical steps\.\*\*[\s\S]*?Say also what does not need\s+testing and why\./);
  assert.match(SKILL_TEXT, /Name the levels that always run with their time[\s\S]*?not as "the fast level"/);
  assert.match(SKILL_TEXT, /3\. Launch when the person says yes\./);
  assert.match(SKILL_TEXT, /\*\*budget per run\*\*[\s\S]*without a budget written there, ask for one before launching this level/);
  assert.match(SKILL_TEXT, /- No level with a cost runs without its estimate shown and the person's yes\./);
});

test('the neighbours hand over in one line, after a yes', () => {
  assert.match(readRepoFile('skills/sizing-design-before-code/SKILL.md'), /offer in one line to draft these\nscenarios with it[\s\S]*only after a yes/);
  assert.match(readRepoFile('skills/verify-debug-systematically/SKILL.md'), /reached production and \/ai1:test-plan-scenarios is available, offer in one line[\s\S]*only after a yes/);
});
