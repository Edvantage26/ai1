import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createTemporaryProject } from './helpers.mjs';
import { findFlowsRegistry, listChangedFiles, planTests, renderTestPlan, describeTestPlanJson, readFlowsRegistryText } from '../src/test/test-plan.mjs';
import { runTestCommand } from '../src/cli/test-command.mjs';

const REGISTRY_WITHOUT_LEVELS = `---
type: Testing
title: Flows
---

# Flows

\`\`\`yaml
flows:
  - id: invite-client
    title: Invite a client
    story: >-
      The professional invites a client by email; the client opens the email,
      signs up and the professional sees them in the list.
    critical: true
    code: ["app/invitations/**", "app/email.py"]
    tests:
      api: tests/test_invite_api.py
  - id: edit-profile
    title: Edit the profile
    story: The client changes their phone number and sees it saved.
    code: ["app/profile/**"]
    tests:
      api: tests/test_profile.py
      browser: e2e/profile.spec.ts
\`\`\`
`;

const REGISTRY_WITH_LEVELS = `# Flows

\`\`\`yaml
levels:
  unit: { runs: always, seconds: 30 }
  api: { runs: touched, seconds_per_flow: 20 }
  llm: { runs: touched, seconds_per_flow: 90, cost_per_flow: 0.40 }
flows:
  - id: book
    title: Book an appointment by chat
    story: A patient asks the assistant for a slot on Thursday and gets it booked.
    code: ["chat/booking/**"]
    tests: { unit: tests/unit, api: tests/api/booking.py, llm: evals/booking.yaml }
  - id: cancel
    title: Cancel by chat
    story: A patient asks to cancel and the slot is freed.
    code: ["chat/cancel/**"]
    tests: { unit: tests/unit, api: false, llm: evals/cancel.yaml }
\`\`\`
`;

function git(repoRoot, gitArguments) {
  return execFileSync('git', ['-C', repoRoot, ...gitArguments], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function writeRepoFile(repoRoot, relativePath, fileText) {
  mkdirSync(dirname(join(repoRoot, relativePath)), { recursive: true });
  writeFileSync(join(repoRoot, relativePath), fileText);
}

function createRepoWithRegistry(registryText) {
  const repoRoot = createTemporaryProject({ version: 2, trunk: 'main' });
  git(repoRoot, ['init', '-q', '-b', 'main']);
  git(repoRoot, ['config', 'user.email', 'test@example.com']);
  git(repoRoot, ['config', 'user.name', 'Test']);
  writeRepoFile(repoRoot, '.ai1/okf/testing/flows.md', registryText);
  writeRepoFile(repoRoot, 'README.md', 'app\n');
  git(repoRoot, ['add', '-A']);
  git(repoRoot, ['commit', '-q', '-m', 'base']);
  git(repoRoot, ['checkout', '-q', '-b', 'change']);
  return repoRoot;
}

function commitFiles(repoRoot, relativePaths) {
  for (const relativePath of relativePaths) writeRepoFile(repoRoot, relativePath, `${relativePath}\n`);
  git(repoRoot, ['add', '-A']);
  git(repoRoot, ['commit', '-q', '-m', 'change']);
}

function captureConsole(runFunction) {
  const printedLines = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (printedText) => printedLines.push(String(printedText));
  console.error = (printedText) => printedLines.push(String(printedText));
  try {
    return { exitCode: runFunction(), output: printedLines.join('\n') };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

test('test plan: a touched critical flow gets its story, the fast level whole, and warns of levels without a test [pre-release-testing:S9]', () => {
  const repoRoot = createRepoWithRegistry(REGISTRY_WITHOUT_LEVELS);
  commitFiles(repoRoot, ['app/invitations/send.py']);
  const { exitCode, output } = captureConsole(() => runTestCommand(repoRoot, ['plan']));
  assert.equal(exitCode, 0);
  assert.match(output, /main\.\.\.HEAD/);
  assert.match(output, /Level api \(always, whole\): not estimated/);
  assert.match(output, /Invite a client \(critical\): The professional invites a client by email; the client opens the email, signs up/);
  assert.match(output, /Invite a client \(critical\): no test at browser/);
  assert.doesNotMatch(output, /Edit the profile/);

  const registry = findFlowsRegistry(repoRoot);
  const changedFiles = listChangedFiles(repoRoot, 'main...HEAD');
  assert.deepEqual(changedFiles, ['app/invitations/send.py']);
  const planJson = describeTestPlanJson(planTests(registry, changedFiles), { revisionRange: 'main...HEAD', registryPath: registry.relativePath });
  assert.deepEqual(planJson.touched, ['invite-client']);
  assert.deepEqual(planJson.uncovered, [{ flow: 'invite-client', level: 'browser' }]);
  assert.equal(planJson.registry, '.ai1/okf/testing/flows.md');
});

test('test plan: a critical touched flow with a test at an expensive level is required before release [pre-release-testing:S9]', () => {
  const registry = readFlowsRegistryText(REGISTRY_WITHOUT_LEVELS.replace('api: tests/test_invite_api.py', 'api: tests/test_invite_api.py\n      browser: e2e/invite.spec.ts'));
  const testPlan = planTests(registry, ['app/email.py', 'app/profile/form.tsx']);
  const planText = renderTestPlan(testPlan, { revisionRange: 'main...HEAD', registryPath: 'flows.md' });
  assert.match(planText, /Level browser \(touched flows only; not estimated\):\n- Invite a client: required before release \(critical\)\.\n- Edit the profile: recommended/);
  assert.doesNotMatch(planText, /without a test/);
});

test('test plan: a change outside every flow proposes only the fast level and says why [pre-release-testing:S10]', () => {
  const repoRoot = createRepoWithRegistry(REGISTRY_WITHOUT_LEVELS);
  commitFiles(repoRoot, ['README.md', 'static/styles.css']);
  const { exitCode, output } = captureConsole(() => runTestCommand(repoRoot, ['plan', 'main..HEAD']));
  assert.equal(exitCode, 0);
  assert.match(output, /Level api \(always, whole\)/);
  assert.match(output, /touches no registered flow: the fast level is enough, nothing more is needed/);
  assert.doesNotMatch(output, /browser/);
});

test('test plan: levels give time and money; two touched llm flows cost 0.80 next to the free ones [pre-release-testing:S11]', () => {
  const registry = readFlowsRegistryText(REGISTRY_WITH_LEVELS);
  const testPlan = planTests(registry, ['chat/booking/slots.py', 'chat/cancel/free.py']);
  const planText = renderTestPlan(testPlan, { revisionRange: 'main...HEAD', registryPath: 'flows.md' });
  assert.match(planText, /Level unit \(always, whole\): ~30 s, free\./);
  assert.match(planText, /Level api \(touched flows only; ~20 s, free\)/);
  assert.match(planText, /Level llm \(touched flows only; ~3 min, cost 0\.80\)/);
  // `api: false`: that level does not apply to the flow, so it is no warning.
  assert.doesNotMatch(planText, /without a test/);
  const planJson = describeTestPlanJson(testPlan, { revisionRange: 'main...HEAD', registryPath: 'flows.md' });
  assert.equal(planJson.levels.find((level) => level.level === 'llm').cost.toFixed(2), '0.80');
});

test('test plan: without levels the first level named is the fast one and the rest are unestimated [pre-release-testing:S11]', () => {
  const registry = readFlowsRegistryText(REGISTRY_WITHOUT_LEVELS);
  assert.deepEqual(registry.levels.map((level) => [level.name, level.runs, level.estimated]), [['api', 'always', false], ['browser', 'touched', false]]);
  const planText = renderTestPlan(planTests(registry, ['app/profile/x.py']), { revisionRange: 'r', registryPath: 'flows.md' });
  assert.match(planText, /Level browser \(touched flows only; not estimated\)/);
});

test('test plan: no registry is an error that names the skill; --registry reads a given file', () => {
  const repoRoot = createRepoWithRegistry('# nothing\n');
  const { exitCode, output } = captureConsole(() => runTestCommand(repoRoot, ['plan']));
  assert.equal(exitCode, 1);
  assert.match(output, /no registry of flows.*test-plan-scenarios/s);
  writeRepoFile(repoRoot, 'docs/flows.md', REGISTRY_WITH_LEVELS);
  assert.equal(findFlowsRegistry(repoRoot, 'docs/flows.md').flows.length, 2);
  assert.throws(() => findFlowsRegistry(repoRoot, 'docs/missing.md'), /no registry at docs\/missing\.md/);
});

test('test plan: a broken registry says what is wrong', () => {
  assert.throws(() => readFlowsRegistryText('```yaml\nflows:\n  - title: no id\n```\n'), /has no `id`/);
  assert.throws(() => readFlowsRegistryText('```yaml\nlevels:\n  a: { runs: sometimes }\nflows: []\n```\n'), /must be always or touched/);
  assert.equal(readFlowsRegistryText('```yaml\nother: 1\n```\n'), null);
});
