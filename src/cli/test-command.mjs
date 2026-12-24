// `ai1 test plan|catches`: the deterministic half of /ai1:test-plan-scenarios (src/test/). Prints the
// result and returns the exit code.

import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHarnessConfig, WORK_DIRECTORY } from '../core/config.mjs';
import { splitCommandArguments } from './command-arguments.mjs';
import { findFlowsRegistry, listChangedFiles, planTests, renderTestPlan, describeTestPlanJson } from '../test/test-plan.mjs';
import { checkTestsCatchBug, describeCatchesVerdict, appendCatchesRecord } from '../test/test-catches.mjs';
import { findPlanRootFor } from './verify-run.mjs';
import { tryGit } from '../core/git.mjs';

export const TEST_USAGE = 'ai1 test plan [<base>..<head>] [--registry <concept>] [--json] | ai1 test catches <commit-before-the-fix> --tests <path> [--tests <path>...] [--fails-with <pattern>] [--plan <slug> --scenario S<n>] -- <test command>';

function readTrunk(repoRoot) {
  const loadedConfig = loadHarnessConfig(repoRoot);
  return loadedConfig.status === 'ok' ? loadedConfig.config.trunk : 'main';
}

// The range when none is given. On a branch: what it changed since it left the trunk (three dots, not
// what the trunk got since). On the trunk itself that is empty, so the first of these that changes
// something: what is not pushed yet (`@{upstream}..HEAD`), then what came since the last tag.
function chooseDefaultRange(repoRoot) {
  const trunk = readTrunk(repoRoot);
  if (tryGit(repoRoot, ['branch', '--show-current']) !== trunk) return `${trunk}...HEAD`;
  const candidateRanges = [];
  if (tryGit(repoRoot, ['rev-parse', '--verify', '--quiet', '@{upstream}'])) candidateRanges.push('@{upstream}..HEAD');
  const lastTag = tryGit(repoRoot, ['describe', '--tags', '--abbrev=0']);
  if (lastTag) candidateRanges.push(`${lastTag}..HEAD`);
  return candidateRanges.find((candidateRange) => listChangedFiles(repoRoot, candidateRange).length) ?? `${trunk}...HEAD`;
}

function runTestPlan(repoRoot, commandArguments) {
  const { positionalArguments, optionValues } = splitCommandArguments(commandArguments, new Set(['--registry']));
  const revisionRange = positionalArguments[0] || chooseDefaultRange(repoRoot);
  const registry = findFlowsRegistry(repoRoot, optionValues['--registry']);
  if (!registry) {
    console.error('ai1: no registry of flows: no concept of .ai1/okf/ has a ```yaml block with a `flows:` key (or pass --registry <file>). /ai1:test-plan-scenarios builds one.');
    return 1;
  }
  const changedFiles = listChangedFiles(repoRoot, revisionRange);
  if (!changedFiles.length && !optionValues['--json']) {
    console.log(`The range ${revisionRange} changes no file, so there is nothing to plan. Give the range to check: ai1 test plan <base>..<head> (the last release tag or deployed commit, ..HEAD).`);
    return 0;
  }
  const testPlan = planTests(registry, changedFiles);
  const planContext = { revisionRange, registryPath: registry.relativePath };
  console.log(optionValues['--json'] ? JSON.stringify(describeTestPlanJson(testPlan, planContext), null, 2) : renderTestPlan(testPlan, planContext));
  return 0;
}

function runTestCatches(repoRoot, commandArguments, currentDirectory) {
  const separatorIndex = commandArguments.indexOf('--');
  if (separatorIndex === -1) throw new Error(`usage: ${TEST_USAGE}`);
  const commandWords = commandArguments.slice(separatorIndex + 1);
  const ownArguments = commandArguments.slice(0, separatorIndex);
  const testPaths = [];
  const remainingArguments = [];
  for (let argumentIndex = 0; argumentIndex < ownArguments.length; argumentIndex += 1) {
    if (ownArguments[argumentIndex] === '--tests') {
      testPaths.push(...String(ownArguments[argumentIndex + 1] ?? '').split(',').map((testPath) => testPath.trim()).filter(Boolean));
      argumentIndex += 1;
    } else remainingArguments.push(ownArguments[argumentIndex]);
  }
  const { positionalArguments, optionValues } = splitCommandArguments(remainingArguments, new Set(['--plan', '--scenario', '--fails-with']));
  const [oldCommit] = positionalArguments;
  if (!oldCommit) throw new Error(`usage: ${TEST_USAGE}`);
  const planSlug = optionValues['--plan'];
  const scenarioId = optionValues['--scenario'];
  if (Boolean(planSlug) !== Boolean(scenarioId)) throw new Error('--plan and --scenario go together: the plan slug and the scenario (S<n>) whose test this is');
  const planDirectory = planSlug ? join(findPlanRootFor(repoRoot, planSlug), WORK_DIRECTORY, planSlug) : null;
  if (planDirectory && !existsSync(join(planDirectory, 'plan.md'))) throw new Error(`no plan at ${WORK_DIRECTORY}/${planSlug}/plan.md`);
  const failurePattern = optionValues['--fails-with'] ? new RegExp(optionValues['--fails-with'], 'm') : null;
  const catchesResult = checkTestsCatchBug({ repoRoot, oldCommit, testPaths, commandWords, failurePattern, currentDirectory });
  // The whole output in a file: the failing assertion the skill asks to read may be far from the end.
  const outputPath = planDirectory
    ? join(planDirectory, `catches-${scenarioId}.log`)
    : join(tmpdir(), `ai1-test-catches-${String(oldCommit).replace(/[^\w.-]/g, '_')}-${Date.now()}.log`);
  writeFileSync(outputPath, catchesResult.outputText);
  console.log(`Ran today's ${testPaths.join(', ')} against ${catchesResult.oldCommitLine}. Whole output: ${outputPath}`);
  if (catchesResult.failureLines) console.log(`Lines that name a failure:\n${catchesResult.failureLines}`);
  console.log(`Last lines:\n${catchesResult.outputTail}`);
  console.log(describeCatchesVerdict(catchesResult));
  if (planDirectory) {
    appendCatchesRecord(planDirectory, { scenario: scenarioId, verdict: catchesResult.verdict, commit: oldCommit, tests: testPaths, command: commandWords.join(' '), at: new Date().toISOString() });
    console.log(`recorded for ${planSlug}:${scenarioId} in ${WORK_DIRECTORY}/${planSlug}/catches.jsonl`);
  }
  return catchesResult.exitCode;
}

export function runTestCommand(repoRoot, commandArguments, { currentDirectory = process.cwd() } = {}) {
  const [subcommandName, ...subcommandArguments] = commandArguments;
  if (subcommandName === 'plan') return runTestPlan(repoRoot, subcommandArguments);
  if (subcommandName === 'catches') return runTestCatches(repoRoot, subcommandArguments, currentDirectory);
  console.log(`usage: ${TEST_USAGE}`);
  return 1;
}
