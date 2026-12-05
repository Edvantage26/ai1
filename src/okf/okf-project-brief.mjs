// okf-project (SessionStart, feature `okf`): what the agent must know of the project before working on
// it (src/okf/okf-project.mjs). Once the project context is started: the rule to ask before guessing
// what neither the code nor the bundle answers, the gaps in one line and the questions still open,
// capped so the whole stays within a few lines. Silent on resume, without a bundle and before the
// project context starts: the session start has no room to spare (see
// test/session-start-budget.test.mjs), and core-setup-repo offers the interview that starts it.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { allowDecision, contextDecision } from '../core/hook-io.mjs';
import { contextList, shortenListTitle } from '../core/context-list.mjs';
import { KNOWLEDGE_BUNDLE_PATH } from '../core/config.mjs';
import { resolveBundleDirectory } from './okf-bundle.mjs';
import { buildGapMap } from './okf-project.mjs';
import { buildStackCatalog } from './okf-stack.mjs';

const MODULE_ID = 'okf-project';
const MAX_QUESTIONS = 2;

export const DOUBT_RULE = 'Project doubts: when a decision depends on something neither the code nor the bundle answers (who it is for, scope, constraints, how it ships, who decides), ask the person before guessing, one question with your recommended answer, and write the answer where it belongs; what they cannot answer now goes to `ai1 okf project question add|assume`.';

// The context parts for a started project; [] when it has not started.
export function describeProjectContext(gapMap) {
  if (!gapMap.started) return [];
  const missingLabels = gapMap.categories.filter((projectCategory) => projectCategory.status === 'missing').map((projectCategory) => projectCategory.label);
  const partialLabels = gapMap.categories.filter((projectCategory) => projectCategory.status === 'partial').map((projectCategory) => projectCategory.label);
  const gapText = [missingLabels.length ? `missing ${missingLabels.join(', ')}` : '', partialLabels.length ? `partial ${partialLabels.join(', ')}` : ''].filter(Boolean).join('; ');
  const pendingQuestions = gapMap.questions.filter((question) => question.status !== 'answered');
  const contextParts = [
    `Project context (\`${KNOWLEDGE_BUNDLE_PATH}/${gapMap.product || 'product.md'}\`, scope and what is out in its \`## Scope\`): ${gapText || 'every category answered'}.${gapText ? ' Fill the gaps when the person has a moment, with /ai1:okf-interview-project (never in the middle of a task).' : ''}`,
  ];
  if (pendingQuestions.length) {
    contextParts.push('Open questions (ask when it fits; an assumption holds until confirmed):', contextList(pendingQuestions.map((question) => `- ${question.id} ${shortenListTitle(question.text)}${question.status === 'assumed' ? ` (assumed: ${shortenListTitle(question.assumption.replace(/ \(\d{4}-\d{2}-\d{2}\)$/, ''))})` : ''}`), (leftOutCount) => `- ... and ${leftOutCount} more: \`ai1 okf project question list\``, { shownAtMost: MAX_QUESTIONS }));
  }
  return contextParts;
}

export default {
  id: MODULE_ID,
  event: 'SessionStart',
  feature: 'okf',
  description: 'Once the project context is started, has the agent ask before guessing what the bundle does not answer, and lists the project gaps and open questions.',
  run({ hookInput, config, projectRoot, environment, homeDirectory }) {
    if (hookInput.source === 'resume') return allowDecision();
    const bundleDirectory = resolveBundleDirectory(projectRoot);
    if (!existsSync(join(bundleDirectory, 'index.md'))) return allowDecision();
    const stackCatalogPieceCount = buildStackCatalog(projectRoot, { environment: environment || process.env, ...(homeDirectory ? { homeDirectory } : {}) }).pieces.length;
    const gapMap = buildGapMap(bundleDirectory, { verifyCommands: config?.verify || [], stackCatalogPieceCount });
    if (!gapMap.started) return allowDecision();
    return contextDecision(MODULE_ID, [DOUBT_RULE, ...describeProjectContext(gapMap)]);
  },
};
