import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { grantsForRepository, hashGrants, isCommandGranted, listGrantsUsedBy, listUngrantedPublishSteps, parseGrants, readActiveGrants, recordGrantApproval, toAllowedToolRules } from '../src/sizing/plan-grants.mjs';

const PLAN_TEXT = `---
title: Engine change
status: approved
permission_mode: auto
---

# Grants
- engine: push main
- engine: run "./scripts/deploy.sh production"
- plugin: edit here

# Steps
- [ ] 1. something
`;

function createRepository(parentDirectory, repoName) {
  const repoRoot = join(parentDirectory, repoName);
  mkdirSync(repoRoot, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', repoRoot]);
  return repoRoot;
}

function createWorkspace(planText = PLAN_TEXT) {
  const workspaceRoot = realpathSync(mkdtempSync(join(tmpdir(), 'ai1-grants-')));
  const conductorRoot = createRepository(workspaceRoot, 'conductor');
  const engineRoot = createRepository(workspaceRoot, 'engine');
  const planPath = join(conductorRoot, '.ai1', 'work', 'engine-change', 'plan.md');
  mkdirSync(join(planPath, '..'), { recursive: true });
  writeFileSync(planPath, planText);
  const environment = { CLAUDE_PLUGIN_DATA: join(workspaceRoot, '.plugin-data') };
  return { workspaceRoot, conductorRoot, engineRoot, planPath, environment };
}

test('parses push, run and edit-here grants and the plan mode; refuses wide or malformed lines', () => {
  const { grants, problems, permissionMode } = parseGrants(PLAN_TEXT);
  assert.deepEqual(grants.map((grant) => grant.kind), ['push', 'run', 'edit-here']);
  assert.equal(permissionMode, 'auto');
  assert.deepEqual(problems, []);
  const wideText = PLAN_TEXT.replace('- plugin: edit here', '- engine: run "git push"\n- engine: run "make"\n- engine: push --force\n- engine: delete everything');
  const { problems: wideProblems } = parseGrants(wideText);
  assert.equal(wideProblems.length, 4);
  assert.match(wideProblems[0], /use "push <branch>"/);
});

test('a push grant matches plain pushes of its branch, never a forced one or another branch [conductor-grants:S2]', () => {
  const [pushGrant] = parseGrants(PLAN_TEXT).grants;
  for (const grantedLine of ['git push origin main', 'git push -u origin main', 'git push origin HEAD:main', 'git -C /x push origin main']) {
    assert.equal(isCommandGranted(grantedLine.split(' '), pushGrant), true, grantedLine);
  }
  for (const refusedLine of ['git push --force origin main', 'git push -f origin main', 'git push origin +main', 'git push origin dev', 'git push', 'git push --mirror origin main']) {
    assert.equal(isCommandGranted(refusedLine.split(' '), pushGrant), false, refusedLine);
  }
  assert.deepEqual(listGrantsUsedBy('npm test && git push origin main', [pushGrant]), ['engine: push main']);
  assert.deepEqual(listGrantsUsedBy('git push origin main --force', [pushGrant]), []);
});

test('grants become narrow allow rules for the delegated run and are picked by repository', () => {
  const { engineRoot, planPath } = createWorkspace();
  const { grants } = parseGrants(PLAN_TEXT);
  const engineGrants = grantsForRepository(grants, engineRoot, planPath);
  assert.deepEqual(engineGrants.map((grant) => grant.kind), ['push', 'run']);
  assert.deepEqual(toAllowedToolRules(engineGrants), [
    'Bash(git push origin main)', 'Bash(git push -u origin main)', 'Bash(git push origin HEAD:main)',
    'Bash(./scripts/deploy.sh production)', 'Bash(./scripts/deploy.sh production *)',
  ]);
});

test('grants count only once approved, and stop counting when changed afterwards or when the plan closes [conductor-grants:S3]', () => {
  const { planPath, environment } = createWorkspace();
  assert.equal(readActiveGrants(planPath, environment).active, false, 'not approved yet');
  recordGrantApproval(planPath, environment);
  const activeGrants = readActiveGrants(planPath, environment);
  assert.equal(activeGrants.active, true);
  assert.equal(activeGrants.grants.length, 3);
  writeFileSync(planPath, PLAN_TEXT.replace('- plugin: edit here', '- plugin: edit here\n- plugin: push main'));
  assert.match(readActiveGrants(planPath, environment).reason, /changed after the person approved/);
  writeFileSync(planPath, PLAN_TEXT.replace('status: approved', 'status: done'));
  assert.match(readActiveGrants(planPath, environment).reason, /expired/);
  assert.equal(hashGrants('---\ntitle: x\n---\n# Steps\n'), '', 'a plan without grants has nothing to pin');
});

test('a repo rule that asks is lifted by a granted command, in the conversation in charge and in a delegated session [conductor-grants:S1]', async () => {
  const repoRulesModule = (await import('../src/guards/repo-rules.mjs')).default;
  const { conductorRoot, engineRoot, planPath, environment } = createWorkspace(PLAN_TEXT.replace('- engine: push main', '- engine: push main\n- conductor: run "./scripts/deploy.sh production"'));
  const config = { rules: [{ id: 'confirm-deploys', on: 'bash', pattern: 'deploy\\.sh|git push', action: 'ask', message: 'deploys are confirmed' }] };
  const runRule = (commandLine, projectRoot, ruleEnvironment) => repoRulesModule.run({ hookInput: { session_id: 's1', tool_name: 'Bash', tool_input: { command: commandLine } }, projectRoot, sharedRoot: projectRoot, config, environment: ruleEnvironment });
  assert.equal(runRule('./scripts/deploy.sh production', conductorRoot, environment).kind, 'ask', 'not approved yet');
  recordGrantApproval(planPath, environment);
  assert.equal(runRule('./scripts/deploy.sh production', conductorRoot, environment).kind, 'allow', 'the conversation in charge runs what the plan grants');
  assert.equal(runRule('./scripts/deploy.sh staging', conductorRoot, environment).kind, 'ask', 'outside the grant');
  // a delegated session in the engine repo, started with that plan
  const delegatedEnvironment = { ...environment, AI1_DELEGATION: 'child-1' };
  mkdirSync(join(environment.CLAUDE_PLUGIN_DATA, 'state', 'delegations'), { recursive: true });
  writeFileSync(join(environment.CLAUDE_PLUGIN_DATA, 'state', 'delegations', 'child-1.json'), JSON.stringify({ session_id: 'child-1', plan_path: planPath }));
  assert.equal(runRule('npm test && git push origin main', engineRoot, delegatedEnvironment).kind, 'allow');
  assert.equal(runRule('git push --force origin main', engineRoot, delegatedEnvironment).kind, 'ask', 'never a forced push');
});

test('a step that pushes or deploys without its grant line is listed; with the grants, or ticked, it is not', () => {
  const planText = (grantsText) => `---\ntitle: t\nstatus: ready\n---\n# Steps\n- [ ] 1. Build the parser\n- [ ] 2. Integración, push y deploy de chat-engine\n- [x] 3. Push the docs\n${grantsText}`;
  assert.deepEqual(listUngrantedPublishSteps(planText('')), [{ stepNumber: 2, text: '2. Integración, push y deploy de chat-engine', missing: ['push <branch>', 'run "<deploy command>"'] }]);
  assert.deepEqual(listUngrantedPublishSteps(planText('# Grants\n- engine: edit here\n')).map((ungrantedStep) => ungrantedStep.missing), [['push <branch>', 'run "<deploy command>"']], 'edit here is not a push grant');
  assert.deepEqual(listUngrantedPublishSteps(planText('# Grants\n- engine: push main\n- engine: run "./deploy.sh prod"\n')), []);
});
