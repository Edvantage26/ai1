// `ai1 test plan [<base>..<head>]`: which tests a change needs, from the project's registry of flows.
// The registry is a concept of the knowledge bundle with a ```yaml block whose top key is `flows:`
// (or the file given with `--registry`). Each flow: `id`, `title`, `story` (in the user's words),
// `code` (globs of the files it runs through), `critical` (money, access, sensitive data) and `tests`
// (`<level>: <path or list>`; `false` when that level does not apply to the flow). Levels are free
// names (`api`, `browser`, `llm`...); an optional `levels:` key of the same block gives each one
// `runs: always|touched`, and its estimate: `seconds` and `cost` for a whole run of an `always` level,
// `seconds_per_flow` and `cost_per_flow` for a `touched` one (cost: money per run, in the block's
// `currency`, USD when not given; none given: free). Without `levels:`, the first level the flows name
// runs always and whole and the rest run only for touched flows, unestimated. An optional `shared:` key
// lists globs of files every flow runs through (a test fixture, a base layout): changing one touches
// every flow.
// The fast level always runs whole; a touched level runs only the touched flows that have a test at
// it, required before release when the flow is critical. Touched flows without a test at a level are
// a warning, never a block. See .ai1/okf/features/test.md.

import { readFileSync, existsSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { runGit } from '../core/git.mjs';
import { matchesAnyGlob } from '../core/path-glob.mjs';
import { listMarkdownFiles } from '../core/markdown-files.mjs';
import { KNOWLEDGE_BUNDLE_PATH } from '../core/config.mjs';
import { loadOkfYaml, isYamlMapping } from '../okf/okf-yaml.mjs';

const YAML_FENCE_PATTERN = /^```ya?ml[ \t]*\r?\n([\s\S]*?)^```/gm;
const FLOWS_KEY_PATTERN = /^flows:/m;
const LEVEL_RUNS_VALUES = new Set(['always', 'touched']);
const DEFAULT_CURRENCY = 'USD';

// { flows, levels } of the first ```yaml block with a `flows:` key in a markdown text; null when none.
export function readFlowsRegistryText(registryText) {
  for (const fenceMatch of registryText.matchAll(YAML_FENCE_PATTERN)) {
    const yamlText = fenceMatch[1];
    if (!FLOWS_KEY_PATTERN.test(yamlText)) continue;
    const registryData = loadOkfYaml(yamlText);
    if (!isYamlMapping(registryData) || !Array.isArray(registryData.flows)) throw new Error('the `flows:` key of the registry must be a list of flows');
    return {
      flows: registryData.flows.map(normalizeFlow),
      levels: normalizeLevels(registryData.levels, registryData.flows),
      currency: String(registryData.currency ?? DEFAULT_CURRENCY),
      shared: registryData.shared === undefined || registryData.shared === null ? [] : [].concat(registryData.shared).map(String),
    };
  }
  return null;
}

function normalizeFlow(rawFlow, flowIndex) {
  if (!isYamlMapping(rawFlow) || !rawFlow.id) throw new Error(`flow #${flowIndex + 1} of the registry has no \`id\``);
  const codeGlobs = rawFlow.code === undefined || rawFlow.code === null ? [] : [].concat(rawFlow.code).map(String);
  return {
    id: String(rawFlow.id),
    title: String(rawFlow.title ?? rawFlow.id),
    story: String(rawFlow.story ?? '').split(/\s+/).filter(Boolean).join(' '),
    code: codeGlobs,
    critical: rawFlow.critical === true,
    tests: isYamlMapping(rawFlow.tests) ? rawFlow.tests : {},
  };
}

function readEstimate(levelSettings, fieldName, levelName) {
  const fieldValue = levelSettings[fieldName];
  if (fieldValue === undefined || fieldValue === null) return null;
  if (typeof fieldValue !== 'number' || fieldValue < 0) throw new Error(`levels.${levelName}.${fieldName} must be a number of 0 or more`);
  return fieldValue;
}

// The levels in order: those of `levels:` when the block has it, else every level the flows name.
function normalizeLevels(rawLevels, rawFlows) {
  if (isYamlMapping(rawLevels)) {
    return Object.entries(rawLevels).map(([levelName, rawSettings], levelIndex) => {
      const levelSettings = isYamlMapping(rawSettings) ? rawSettings : {};
      const runs = levelSettings.runs ?? (levelIndex === 0 ? 'always' : 'touched');
      if (!LEVEL_RUNS_VALUES.has(runs)) throw new Error(`levels.${levelName}.runs must be always or touched`);
      return {
        name: levelName,
        runs,
        estimated: true,
        seconds: readEstimate(levelSettings, 'seconds', levelName),
        secondsPerFlow: readEstimate(levelSettings, 'seconds_per_flow', levelName),
        // A level declared without a cost is free; one with no estimate at all is "unestimated".
        cost: readEstimate(levelSettings, 'cost', levelName) ?? 0,
        costPerFlow: readEstimate(levelSettings, 'cost_per_flow', levelName) ?? 0,
      };
    });
  }
  const levelNames = [];
  for (const rawFlow of rawFlows) {
    for (const levelName of Object.keys(isYamlMapping(rawFlow?.tests) ? rawFlow.tests : {})) {
      if (!levelNames.includes(levelName)) levelNames.push(levelName);
    }
  }
  return levelNames.map((levelName, levelIndex) => ({
    name: levelName, runs: levelIndex === 0 ? 'always' : 'touched', estimated: false, seconds: null, secondsPerFlow: null, cost: null, costPerFlow: null,
  }));
}

// { relativePath, flows, levels } of the registry: the `--registry` file (from the repo root or the
// bundle), else the first concept of the bundle with a `flows:` block; null when the repo has none.
export function findFlowsRegistry(repoRoot, registryOption) {
  if (registryOption) {
    const candidatePaths = isAbsolute(registryOption) ? [registryOption] : [join(repoRoot, registryOption), join(repoRoot, KNOWLEDGE_BUNDLE_PATH, registryOption)];
    const registryPath = candidatePaths.find((candidatePath) => existsSync(candidatePath));
    if (!registryPath) throw new Error(`no registry at ${registryOption}`);
    const registry = readFlowsRegistryText(readFileSync(registryPath, 'utf8'));
    if (!registry) throw new Error(`${registryOption} has no \`\`\`yaml block with a \`flows:\` key`);
    return { relativePath: relative(repoRoot, registryPath).split('\\').join('/'), ...registry };
  }
  for (const conceptPath of listMarkdownFiles(join(repoRoot, KNOWLEDGE_BUNDLE_PATH)).sort()) {
    const conceptText = readFileSync(conceptPath, 'utf8');
    if (!FLOWS_KEY_PATTERN.test(conceptText)) continue;
    const registry = readFlowsRegistryText(conceptText);
    if (registry) return { relativePath: relative(repoRoot, conceptPath).split('\\').join('/'), ...registry };
  }
  return null;
}

// Files a revision range touches. --no-renames: a moved file lists its old path too, so a flow
// registered by the old path still counts.
export function listChangedFiles(repoRoot, revisionRange) {
  return runGit(repoRoot, ['diff', '--name-only', '--no-renames', revisionRange]).split('\n').map((changedFile) => changedFile.trim()).filter(Boolean);
}

function flowHasTestAt(flow, levelName) {
  const levelTests = flow.tests[levelName];
  return levelTests !== undefined && levelTests !== null && levelTests !== false && !(Array.isArray(levelTests) && levelTests.length === 0) && levelTests !== '';
}

function levelDoesNotApply(flow, levelName) {
  return flow.tests[levelName] === false;
}

function sumEstimate(perFlowValue, flowCount) {
  return perFlowValue === null ? null : perFlowValue * flowCount;
}

// The test plan of a change: { touchedFlows, untouchedFlows, sharedFiles, alwaysLevels, touchedLevels,
// uncovered, currency }. A touched level also carries the touched flows with no test at it yet and what
// writing and running those would take, so a costly level shows its price before its tests exist.
export function planTests(registry, changedFiles) {
  const sharedFiles = changedFiles.filter((changedFile) => matchesAnyGlob(changedFile, registry.shared ?? []));
  const touchedFlows = sharedFiles.length ? registry.flows : registry.flows.filter((flow) => changedFiles.some((changedFile) => matchesAnyGlob(changedFile, flow.code)));
  const untouchedFlows = registry.flows.filter((flow) => !touchedFlows.includes(flow));
  const alwaysLevels = registry.levels.filter((level) => level.runs === 'always');
  const touchedLevels = registry.levels.filter((level) => level.runs === 'touched').map((level) => {
    const levelFlows = touchedFlows.filter((flow) => flowHasTestAt(flow, level.name));
    const untestedFlows = touchedFlows.filter((flow) => !flowHasTestAt(flow, level.name) && !levelDoesNotApply(flow, level.name));
    return {
      ...level,
      requiredFlows: levelFlows.filter((flow) => flow.critical),
      recommendedFlows: levelFlows.filter((flow) => !flow.critical),
      untestedFlows,
      totalSeconds: sumEstimate(level.secondsPerFlow, levelFlows.length),
      totalCost: sumEstimate(level.costPerFlow, levelFlows.length),
      untestedSeconds: sumEstimate(level.secondsPerFlow, untestedFlows.length),
      untestedCost: sumEstimate(level.costPerFlow, untestedFlows.length),
    };
  }).filter((level) => level.requiredFlows.length || level.recommendedFlows.length || level.untestedFlows.length);
  const uncovered = [];
  for (const flow of touchedFlows) {
    const missingLevels = registry.levels.map((level) => level.name).filter((levelName) => !flowHasTestAt(flow, levelName) && !levelDoesNotApply(flow, levelName));
    if (missingLevels.length) uncovered.push({ flow, levels: missingLevels });
  }
  return { touchedFlows, untouchedFlows, sharedFiles, alwaysLevels, touchedLevels, uncovered, currency: registry.currency ?? DEFAULT_CURRENCY };
}

function formatDuration(totalSeconds) {
  if (totalSeconds === null) return 'time not estimated';
  return totalSeconds < 90 ? `~${Math.round(totalSeconds)} s` : `~${Math.round(totalSeconds / 60)} min`;
}

function formatCost(totalCost, currency) {
  if (totalCost === null) return 'cost not estimated';
  return totalCost === 0 ? 'free' : `cost ${totalCost.toFixed(2)} ${currency}`;
}

function formatEstimate(level, totalSeconds, totalCost, currency) {
  if (!level.estimated) return 'not estimated';
  return `${formatDuration(totalSeconds)}, ${formatCost(totalCost, currency)}`;
}

export function renderTestPlan(testPlan, { revisionRange, registryPath }) {
  const { currency } = testPlan;
  const outputLines = [`Test plan for ${revisionRange} (flows from ${registryPath}):`];
  for (const level of testPlan.alwaysLevels) {
    outputLines.push(`Level ${level.name} (always, whole): ${formatEstimate(level, level.seconds, level.cost, currency)}.`);
  }
  if (!testPlan.touchedFlows.length) {
    const alwaysNames = testPlan.alwaysLevels.map((level) => `${level.name} (${formatEstimate(level, level.seconds, level.cost, currency)})`).join(', ');
    outputLines.push(alwaysNames
      ? `The change touches no registered flow: the levels that always run are enough (${alwaysNames}); nothing more is needed.`
      : 'The change touches no registered flow and no level always runs: nothing is needed.');
    return outputLines.join('\n');
  }
  if (testPlan.sharedFiles.length) outputLines.push('', `Shared files changed, so every flow counts as touched: ${testPlan.sharedFiles.join(', ')}.`);
  outputLines.push('', 'Flows the change touches:');
  for (const flow of testPlan.touchedFlows) {
    outputLines.push(`- ${flow.title}${flow.critical ? ' (critical)' : ''}: ${flow.story || '(no story in the registry)'}`);
  }
  for (const level of testPlan.touchedLevels) {
    const hasTestsToRun = level.requiredFlows.length + level.recommendedFlows.length > 0;
    outputLines.push('', `Level ${level.name} (touched flows only; ${hasTestsToRun ? formatEstimate(level, level.totalSeconds, level.totalCost, currency) : 'no test to run yet'}):`);
    for (const flow of level.requiredFlows) outputLines.push(`- ${flow.title}: required before release (critical).`);
    for (const flow of level.recommendedFlows) outputLines.push(`- ${flow.title}: recommended; the person decides.`);
    if (level.untestedFlows.length) {
      outputLines.push(`- No test here yet for ${level.untestedFlows.map((flow) => flow.title).join(', ')}: writing and running ${level.untestedFlows.length === 1 ? 'it' : 'them'} would add ${formatEstimate(level, level.untestedSeconds, level.untestedCost, currency)} per run.`);
    }
  }
  if (testPlan.uncovered.length) {
    outputLines.push('', 'Touched flows without a test (a warning, not a block):');
    for (const { flow, levels } of testPlan.uncovered) outputLines.push(`- ${flow.title}${flow.critical ? ' (critical)' : ''}: no test at ${levels.join(', ')}.`);
  }
  if (testPlan.untouchedFlows.length) {
    const alwaysText = testPlan.alwaysLevels.length ? `; the levels that always run (${testPlan.alwaysLevels.map((level) => level.name).join(', ')}) still cover them` : '';
    outputLines.push('', `Not needed beyond that: ${testPlan.untouchedFlows.map((flow) => flow.title).join(', ')} (the change touches none of their code${alwaysText}).`);
  }
  return outputLines.join('\n');
}

export function describeTestPlanJson(testPlan, { revisionRange, registryPath }) {
  return {
    range: revisionRange,
    registry: registryPath,
    currency: testPlan.currency,
    shared: testPlan.sharedFiles,
    always: testPlan.alwaysLevels.map((level) => ({ level: level.name, seconds: level.seconds, cost: level.cost })),
    touched: testPlan.touchedFlows.map((flow) => flow.id),
    not_needed: testPlan.untouchedFlows.map((flow) => flow.id),
    levels: testPlan.touchedLevels.map((level) => ({
      level: level.name,
      required: level.requiredFlows.map((flow) => flow.id),
      recommended: level.recommendedFlows.map((flow) => flow.id),
      seconds: level.totalSeconds,
      cost: level.totalCost,
      untested: level.untestedFlows.map((flow) => flow.id),
      untested_seconds: level.untestedSeconds,
      untested_cost: level.untestedCost,
    })),
    uncovered: testPlan.uncovered.flatMap(({ flow, levels }) => levels.map((levelName) => ({ flow: flow.id, level: levelName }))),
  };
}
