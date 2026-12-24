// test-brief (SessionStart, feature `test`): in a repo that already knows how it is tested - the
// project's test customization (.ai1/skills/test/customization.md) or a registry of flows in the
// bundle's testing/ folder (flows.md, where /ai1:test-plan-scenarios writes it, or any other concept
// there with a `flows:` key) - one line naming the skill for before a release and after a bug that
// reached production. Silent in any other repo. Reads one folder of a few files at most, so it stays in
// milliseconds; `ai1 test plan` still finds a registry anywhere in the bundle.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allowDecision, contextDecision } from '../core/hook-io.mjs';
import { AI1_DIRECTORY, KNOWLEDGE_BUNDLE_PATH } from '../core/config.mjs';

const MODULE_ID = 'test-brief';
export const TEST_CUSTOMIZATION_PATH = `${AI1_DIRECTORY}/skills/test/customization.md`;
export const TESTING_CONCEPTS_PATH = `${KNOWLEDGE_BUNDLE_PATH}/testing`;
export const DEFAULT_FLOWS_REGISTRY_PATH = `${TESTING_CONCEPTS_PATH}/flows.md`;
const FLOWS_KEY_PATTERN = /^flows:/m;

function hasFlowsRegistryInTestingFolder(projectRoot) {
  const testingDirectory = join(projectRoot, TESTING_CONCEPTS_PATH);
  if (!existsSync(testingDirectory)) return false;
  try {
    return readdirSync(testingDirectory).some((fileName) => fileName.endsWith('.md') && FLOWS_KEY_PATTERN.test(readFileSync(join(testingDirectory, fileName), 'utf8')));
  } catch {
    return false;
  }
}

export const TEST_BRIEF_TEXT = 'Test: before a release, or after fixing a bug that reached production, decide what to test and test it as people use it with /ai1:test-plan-scenarios (`ai1 test plan` crosses the change with the registry of flows; `ai1 test catches` proves a fix\'s test fails on the old code).';

export default {
  id: MODULE_ID,
  event: 'SessionStart',
  feature: 'test',
  description: 'In a repo with its test customization or registry of flows, names /ai1:test-plan-scenarios at session start.',
  run({ hookInput, projectRoot }) {
    if (hookInput.source === 'resume') return allowDecision();
    const knowsHowToTest = existsSync(join(projectRoot, TEST_CUSTOMIZATION_PATH)) || hasFlowsRegistryInTestingFolder(projectRoot);
    return knowsHowToTest ? contextDecision(MODULE_ID, TEST_BRIEF_TEXT) : allowDecision();
  },
};
