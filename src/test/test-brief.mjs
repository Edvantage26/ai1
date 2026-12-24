// test-brief (SessionStart, feature `test`): in a repo that already knows how it is tested - the
// project's test customization (.ai1/skills/test/customization.md) or the registry of flows at its
// usual place (.ai1/okf/testing/flows.md, where /ai1:test-plan-scenarios writes it) - one line naming the
// skill for before a release and after a bug that reached production. Silent in any other repo. Only
// checks whether two paths exist, so it stays in milliseconds.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { allowDecision, contextDecision } from '../core/hook-io.mjs';
import { AI1_DIRECTORY, KNOWLEDGE_BUNDLE_PATH } from '../core/config.mjs';

const MODULE_ID = 'test-brief';
export const TEST_CUSTOMIZATION_PATH = `${AI1_DIRECTORY}/skills/test/customization.md`;
export const DEFAULT_FLOWS_REGISTRY_PATH = `${KNOWLEDGE_BUNDLE_PATH}/testing/flows.md`;

export const TEST_BRIEF_TEXT = 'Test: before a release, or after fixing a bug that reached production, decide what to test and test it as people use it with /ai1:test-plan-scenarios (`ai1 test plan` crosses the change with the registry of flows; `ai1 test catches` proves a fix\'s test fails on the old code).';

export default {
  id: MODULE_ID,
  event: 'SessionStart',
  feature: 'test',
  description: 'In a repo with its test customization or registry of flows, names /ai1:test-plan-scenarios at session start.',
  run({ hookInput, projectRoot }) {
    if (hookInput.source === 'resume') return allowDecision();
    const knowsHowToTest = [TEST_CUSTOMIZATION_PATH, DEFAULT_FLOWS_REGISTRY_PATH].some((relativePath) => existsSync(join(projectRoot, relativePath)));
    return knowsHowToTest ? contextDecision(MODULE_ID, TEST_BRIEF_TEXT) : allowDecision();
  },
};
