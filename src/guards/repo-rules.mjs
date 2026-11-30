// repo-rules (PreToolUse, feature `danger`): the repo's own rules from `rules` in .ai1/config.json,
// so a project rule ("use pnpm", "never edit generated/") is a mechanism instead of a CLAUDE.md line.
// `bash` rules test each simple command of the line (words joined, quotes removed); `edit` rules
// limit by `paths` and/or test `pattern` against the new text; `mcp` rules test `tool` against the MCP tool
// name and `pattern` against its JSON input. `flags` (e.g. "i") apply to both. Rules were validated when the config
// loaded (core/repo-rules-config). Inputs are capped so a slow pattern stays bounded.

import { relative } from 'node:path';
import { allowDecision, askDecision, denyDecision } from '../core/hook-io.mjs';
import { matchesAnyGlob } from '../core/path-glob.mjs';
import { splitSimpleCommands } from '../core/shell-parse.mjs';
import { consumeOneTimeAllow, oneTimeAllowSubject } from '../delegate/delegate-state.mjs';
import { areFlaggedCommandsGranted, readSessionGrants } from '../sizing/plan-grants.mjs';

const MODULE_ID = 'repo-rules';
const MAX_TESTED_CHARACTERS = 20000;

function newTextOfEdit(toolInput) {
  if (typeof toolInput.content === 'string') return toolInput.content;
  if (Array.isArray(toolInput.edits)) return toolInput.edits.map((fileEdit) => fileEdit.new_string || '').join('\n');
  return toolInput.new_string ?? toolInput.new_source ?? '';
}

function ruleRegExp(repoRule, patternText) {
  return new RegExp(patternText, repoRule.flags || '');
}

export function isMcpToolName(toolName) {
  return typeof toolName === 'string' && toolName.startsWith('mcp__');
}

export function findRepoRuleMatches(hookInput, projectRoot, repoRules = []) {
  const toolInput = hookInput.tool_input || {};
  const isBash = hookInput.tool_name === 'Bash';
  const isMcp = isMcpToolName(hookInput.tool_name);
  const ruleEvent = isBash ? 'bash' : isMcp ? 'mcp' : 'edit';
  const applicableRules = repoRules.filter((repoRule) => repoRule.on === ruleEvent);
  if (applicableRules.length === 0) return [];
  if (isMcp) {
    const inputText = JSON.stringify(toolInput).slice(0, MAX_TESTED_CHARACTERS);
    return applicableRules.filter((repoRule) => (repoRule.tool === undefined || ruleRegExp(repoRule, repoRule.tool).test(hookInput.tool_name))
      && (repoRule.pattern === undefined || ruleRegExp(repoRule, repoRule.pattern).test(inputText)));
  }
  if (isBash) {
    const commandTexts = splitSimpleCommands(String(toolInput.command || '')).map(({ text }) => text.slice(0, MAX_TESTED_CHARACTERS));
    return applicableRules.filter((repoRule) => {
      const rulePattern = ruleRegExp(repoRule, repoRule.pattern);
      return commandTexts.some((commandText) => rulePattern.test(commandText));
    });
  }
  const editedPath = toolInput.file_path || toolInput.notebook_path;
  if (typeof editedPath !== 'string') return [];
  const relativePath = relative(projectRoot, editedPath).split('\\').join('/');
  const newText = String(newTextOfEdit(toolInput)).slice(0, MAX_TESTED_CHARACTERS);
  return applicableRules.filter((repoRule) => (!repoRule.paths || matchesAnyGlob(relativePath, repoRule.paths))
    && (repoRule.pattern === undefined || ruleRegExp(repoRule, repoRule.pattern).test(newText)));
}

export default {
  id: MODULE_ID,
  event: 'PreToolUse',
  toolNames: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'mcp__*'],
  feature: 'danger',
  description: 'Applies the repo\'s own rules (`rules` in .ai1/config.json): ask or refuse matching commands and edits.',
  run({ hookInput, projectRoot, sharedRoot, config, environment }) {
    const matchedRules = findRepoRuleMatches(hookInput, projectRoot, config.rules);
    if (matchedRules.length === 0) return allowDecision();
    const ruleLines = matchedRules.map((repoRule) => `[${repoRule.id}] ${repoRule.message}`).join(' ');
    if (matchedRules.some((repoRule) => repoRule.action === 'deny')) {
      return denyDecision(MODULE_ID, `${ruleLines} (a rule of this repo). Do not reach the same result another way; if it seems wrong, tell the person.`, matchedRules.map((repoRule) => repoRule.id));
    }
    // The person confirmed this exact call once for a delegated session (ai1 delegate --allow-once).
    if (consumeOneTimeAllow(hookInput.session_id, projectRoot, oneTimeAllowSubject(hookInput.tool_input), environment)) return allowDecision();
    // Or approved it up front in a plan's `# Grants`: every command the asking rules flag is granted.
    if (hookInput.tool_name === 'Bash') {
      const askingPatterns = matchedRules.map((repoRule) => ruleRegExp(repoRule, repoRule.pattern));
      const isFlagged = (simpleCommand) => askingPatterns.some((rulePattern) => rulePattern.test(simpleCommand.text.slice(0, MAX_TESTED_CHARACTERS)));
      if (areFlaggedCommandsGranted(hookInput.tool_input?.command, readSessionGrants({ projectRoot, sharedRoot, environment }), isFlagged)) return allowDecision();
    }
    return askDecision(MODULE_ID, `${ruleLines} (a rule of this repo). The person confirms.`, matchedRules.map((repoRule) => repoRule.id));
  },
};
