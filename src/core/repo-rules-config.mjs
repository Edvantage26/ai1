// The `rules` of .ai1/config.json: a repo's own block/ask rules, run by the repo-rules module.
// A rule that does not validate is dropped with a notice at session start, never an error: one bad
// rule must not switch off the rest of the harness.

import { matchesAnyGlob } from './path-glob.mjs';

// bash: each simple command of a shell call; edit: file edits; mcp: MCP tool calls (`tool` against the
// tool name, `pattern` against its JSON input).
export const REPO_RULE_EVENTS = ['bash', 'edit', 'mcp'];
export const REPO_RULE_ACTIONS = ['ask', 'deny'];
export const MAX_RULE_PATTERN_LENGTH = 300;
// why: the incident or decision behind the rule; examples: lines it must catch and let through;
// commit: also checked on commits by the standalone checker (.ai1/hooks/check-rules.mjs), edit rules only.
const REPO_RULE_FIELDS = new Set(['id', 'on', 'pattern', 'flags', 'tool', 'paths', 'action', 'message', 'why', 'examples', 'commit']);
const RULE_EXAMPLE_KINDS = ['catches', 'allows'];
// Regular expression flags a rule may set: i (case-insensitive), m, s, u.
const RULE_FLAGS_SHAPE = /^[imsu]*$/;

function listRegExpProblems(fieldName, patternText, flagsText) {
  if (typeof patternText !== 'string' || !patternText || patternText.length > MAX_RULE_PATTERN_LENGTH) {
    return [`"${fieldName}" must be a regular expression of 1-${MAX_RULE_PATTERN_LENGTH} characters`];
  }
  try {
    new RegExp(patternText, flagsText);
  } catch (patternError) {
    return [`"${fieldName}" is not a valid regular expression (${patternError.message})`];
  }
  return [];
}
const RULE_ID_SHAPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function listExamplesShapeProblems(ruleExamples) {
  const isObject = ruleExamples && typeof ruleExamples === 'object' && !Array.isArray(ruleExamples);
  const isWellShaped = isObject
    && Object.keys(ruleExamples).every((exampleKind) => RULE_EXAMPLE_KINDS.includes(exampleKind))
    && RULE_EXAMPLE_KINDS.every((exampleKind) => ruleExamples[exampleKind] === undefined
      || (Array.isArray(ruleExamples[exampleKind]) && ruleExamples[exampleKind].every((exampleText) => typeof exampleText === 'string')));
  return isWellShaped ? [] : ['"examples" must be { "catches": [...], "allows": [...] } with lists of strings'];
}

// What an example is tested against: the rule's pattern, else its MCP tool name, else its paths.
function exampleMatcher(repoRule) {
  const regExpFlags = repoRule.flags || '';
  if (repoRule.pattern !== undefined) return (exampleText) => new RegExp(repoRule.pattern, regExpFlags).test(exampleText);
  if (repoRule.tool !== undefined) return (exampleText) => new RegExp(repoRule.tool, regExpFlags).test(exampleText);
  return (exampleText) => matchesAnyGlob(exampleText, repoRule.paths || []);
}

// Examples a valid rule gets wrong: a `catches` it misses or an `allows` it matches. The rule still runs.
export function listFailingRuleExamples(repoRule) {
  if (!repoRule.examples) return [];
  const isMatch = exampleMatcher(repoRule);
  const missedCatches = (repoRule.examples.catches || []).filter((exampleText) => !isMatch(exampleText)).map((exampleText) => `misses "${exampleText}"`);
  const matchedAllows = (repoRule.examples.allows || []).filter((exampleText) => isMatch(exampleText)).map((exampleText) => `matches "${exampleText}"`);
  return [...missedCatches, ...matchedAllows];
}

// Problems of one rule, as short phrases (empty when the rule is valid).
export function listRepoRuleProblems(repoRule) {
  if (!repoRule || typeof repoRule !== 'object' || Array.isArray(repoRule)) return ['must be an object'];
  const ruleProblems = Object.keys(repoRule).filter((fieldName) => !REPO_RULE_FIELDS.has(fieldName)).map((fieldName) => `unknown field "${fieldName}"`);
  if (typeof repoRule.id !== 'string' || !RULE_ID_SHAPE.test(repoRule.id)) ruleProblems.push('"id" must be kebab-case (e.g. use-pnpm)');
  if (!REPO_RULE_EVENTS.includes(repoRule.on)) ruleProblems.push(`"on" must be ${REPO_RULE_EVENTS.join(' or ')}`);
  if (!REPO_RULE_ACTIONS.includes(repoRule.action)) ruleProblems.push(`"action" must be ${REPO_RULE_ACTIONS.join(' or ')}`);
  if (typeof repoRule.message !== 'string' || !repoRule.message.trim()) ruleProblems.push('"message" must say why and what to do instead');
  const flagsAreValid = repoRule.flags === undefined || (typeof repoRule.flags === 'string' && RULE_FLAGS_SHAPE.test(repoRule.flags));
  if (!flagsAreValid) ruleProblems.push('"flags" may only hold i, m, s or u (e.g. "i" for case-insensitive)');
  const regExpFlags = flagsAreValid ? repoRule.flags || '' : '';
  if (repoRule.pattern !== undefined) ruleProblems.push(...listRegExpProblems('pattern', repoRule.pattern, regExpFlags));
  if (repoRule.tool !== undefined) {
    ruleProblems.push(...listRegExpProblems('tool', repoRule.tool, regExpFlags));
    if (repoRule.on !== 'mcp') ruleProblems.push('"tool" only applies to mcp rules');
  }
  if (repoRule.paths !== undefined) {
    const isListOfGlobs = Array.isArray(repoRule.paths) && repoRule.paths.length > 0 && repoRule.paths.every((pathGlob) => typeof pathGlob === 'string' && pathGlob.trim());
    if (!isListOfGlobs) ruleProblems.push('"paths" must be a non-empty list of globs');
    if (repoRule.on !== 'edit') ruleProblems.push('"paths" only applies to edit rules');
  }
  if (repoRule.why !== undefined && (typeof repoRule.why !== 'string' || !repoRule.why.trim())) ruleProblems.push('"why" must say, in one line, the incident or decision behind the rule');
  if (repoRule.examples !== undefined) ruleProblems.push(...listExamplesShapeProblems(repoRule.examples));
  if (repoRule.commit !== undefined) {
    if (typeof repoRule.commit !== 'boolean') ruleProblems.push('"commit" must be true or false');
    else if (repoRule.commit && repoRule.on !== 'edit') ruleProblems.push('"commit" only applies to edit rules (commits carry files, not commands)');
  }
  if (repoRule.on === 'bash' && repoRule.pattern === undefined) ruleProblems.push('a bash rule needs "pattern"');
  if (repoRule.on === 'mcp' && repoRule.pattern === undefined && repoRule.tool === undefined) ruleProblems.push('an mcp rule needs "tool", "pattern" or both');
  if (repoRule.on === 'edit' && repoRule.pattern === undefined && repoRule.paths === undefined) ruleProblems.push('an edit rule needs "pattern", "paths" or both');
  return ruleProblems;
}

// { validRules, notices }: the rules that run, and one line per dropped rule (duplicate ids included).
export function splitRepoRules(repoRules = []) {
  const validRules = [];
  const notices = [];
  const seenRuleIds = new Set();
  repoRules.forEach((repoRule, ruleIndex) => {
    const ruleProblems = listRepoRuleProblems(repoRule);
    if (!ruleProblems.length && seenRuleIds.has(repoRule.id)) ruleProblems.push(`"id" ${repoRule.id} is repeated`);
    if (ruleProblems.length) {
      notices.push(`.ai1/config.json rules[${ruleIndex}]${typeof repoRule?.id === 'string' ? ` (${repoRule.id})` : ''} is ignored: ${ruleProblems.join('; ')}. Tell the person so it can be fixed.`);
      return;
    }
    seenRuleIds.add(repoRule.id);
    validRules.push(repoRule);
    const failingExamples = listFailingRuleExamples(repoRule);
    if (failingExamples.length) {
      notices.push(`.ai1/config.json rule ${repoRule.id} gets its own examples wrong: ${failingExamples.join('; ')}. It still runs; tell the person so the pattern or the example can be fixed.`);
    }
  });
  return { validRules, notices };
}
