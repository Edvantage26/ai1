// okf-project (SessionStart, feature `okf`): what the agent must know of the project before working on
// it (src/okf/okf-project.mjs). Once the project context is started: the rule to ask before guessing
// what neither the code nor the bundle answers, the gaps in one line and the questions still open,
// capped so the whole stays within a few lines, counted per person to ask. Before the project context
// starts, only the open questions when there are any (they can be added from any task, without the
// interview). Silent on resume and without a bundle: the session start has no room to spare (see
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

export const DOUBT_RULE = 'Project doubts: when a decision depends on something neither the code nor the bundle answers (who it is for, scope, constraints, how it ships, who decides), ask the person before guessing, one question with your recommended answer, and write the answer where it belongs; what they cannot answer now, or only someone else can (a client, the team), goes to `ai1 okf project question add --ask <who> --about <category|concept.md>`, and `assume` to go on meanwhile.';

// The context parts for a started project; [] when it has not started.
export function describeProjectContext(gapMap) {
  if (!gapMap.started) return [];
  const missingLabels = gapMap.categories.filter((projectCategory) => projectCategory.status === 'missing').map((projectCategory) => projectCategory.label);
  const partialLabels = gapMap.categories.filter((projectCategory) => projectCategory.status === 'partial').map((projectCategory) => projectCategory.label);
  const gapText = [missingLabels.length ? `missing ${missingLabels.join(', ')}` : '', partialLabels.length ? `partial ${partialLabels.join(', ')}` : ''].filter(Boolean).join('; ');
  const contextParts = [
    `Project context (\`${KNOWLEDGE_BUNDLE_PATH}/${gapMap.product || 'product.md'}\`, scope and what is out in its \`## Scope\`): ${gapText || 'every category answered'}.${gapText ? ' Fill the gaps when the person has a moment, with /ai1:okf-interview-project (never in the middle of a task).' : ''}`,
  ];
  return [...contextParts, ...describeOpenQuestions(gapMap.questions)];
}

// The pending questions: how many to ask each person (when any names one), then the first few.
export function describeOpenQuestions(questions) {
  const pendingQuestions = questions.filter((question) => question.status !== 'answered');
  if (!pendingQuestions.length) return [];
  const contextParts = [];
  if (pendingQuestions.some((question) => question.ask)) {
    const countByPerson = new Map();
    for (const question of pendingQuestions) countByPerson.set(question.ask || 'the person', (countByPerson.get(question.ask || 'the person') || 0) + 1);
    contextParts.push(`Open questions by who to ask: ${[...countByPerson].map(([personName, questionCount]) => `${personName} ${questionCount}`).join(', ')} (\`ai1 okf project question list --ask <who>\`; when the person is about to write to them, offer to gather them in one message).`);
  }
  contextParts.push('Open questions (ask when it fits; an assumption holds until confirmed):', contextList(pendingQuestions.map((question) => `- ${question.id} ${question.ask ? `[${question.ask}] ` : ''}${shortenListTitle(question.text)}${question.status === 'assumed' ? ` (assumed: ${shortenListTitle(question.assumption.replace(/ \(\d{4}-\d{2}-\d{2}\)$/, ''))})` : ''}`), (leftOutCount) => `- ... and ${leftOutCount} more: \`ai1 okf project question list\``, { shownAtMost: MAX_QUESTIONS }));
  return contextParts;
}

export default {
  id: MODULE_ID,
  event: 'SessionStart',
  feature: 'okf',
  description: 'Once the project context is started, has the agent ask before guessing what the bundle does not answer, and lists the project gaps; lists the open questions and how many to ask each person, started or not.',
  run({ hookInput, config, projectRoot, environment, homeDirectory }) {
    if (hookInput.source === 'resume') return allowDecision();
    const bundleDirectory = resolveBundleDirectory(projectRoot);
    if (!existsSync(join(bundleDirectory, 'index.md'))) return allowDecision();
    const stackCatalogPieceCount = buildStackCatalog(projectRoot, { environment: environment || process.env, ...(homeDirectory ? { homeDirectory } : {}) }).pieces.length;
    const gapMap = buildGapMap(bundleDirectory, { verifyCommands: config?.verify || [], stackCatalogPieceCount });
    if (!gapMap.started) {
      const openQuestionParts = describeOpenQuestions(gapMap.questions);
      return openQuestionParts.length ? contextDecision(MODULE_ID, openQuestionParts) : allowDecision();
    }
    return contextDecision(MODULE_ID, [DOUBT_RULE, ...describeProjectContext(gapMap)]);
  },
};
