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

export const DOUBT_RULE = 'Project doubts: when a decision depends on something neither the code nor the bundle answers (who it is for, scope, constraints, how it ships, who decides), ask the person before guessing, one question with your recommended answer, and write the answer where it belongs; what they cannot answer now, or only someone else can (a client, the team), goes to `ai1 okf question add --ask <who> --about <category|concept.md>`, and `assume` to go on meanwhile; what someone has to do or send (an access, material) goes to `ai1 okf request add --ask <who> [--blocks "<what>"]`.';

// The context parts for a started project; [] when it has not started.
export function describeProjectContext(gapMap) {
  if (!gapMap.started) return [];
  const missingLabels = gapMap.categories.filter((projectCategory) => projectCategory.status === 'missing').map((projectCategory) => projectCategory.label);
  const partialLabels = gapMap.categories.filter((projectCategory) => projectCategory.status === 'partial').map((projectCategory) => projectCategory.label);
  const gapText = [missingLabels.length ? `missing ${missingLabels.join(', ')}` : '', partialLabels.length ? `partial ${partialLabels.join(', ')}` : ''].filter(Boolean).join('; ');
  const contextParts = [
    `Project context (\`${KNOWLEDGE_BUNDLE_PATH}/${gapMap.product || 'product.md'}\`, scope and what is out in its \`## Scope\`): ${gapText || 'every category answered'}.${gapText ? ' Fill the gaps when the person has a moment, with /ai1:okf-interview-project (never in the middle of a task).' : ''}`,
  ];
  return [...contextParts, ...describeOpenQuestions(gapMap.items)];
}

const countLabel = (itemCount, singularWord) => `${itemCount} ${singularWord}${itemCount === 1 ? '' : 's'}`;

// The pending questions and requests: how many of each are pending with each person (when any names
// one), then the first few, requests that block something first.
export function describeOpenQuestions(items) {
  const pendingItems = items.filter((item) => item.kind === 'request' ? item.status === 'open' : item.status !== 'answered');
  if (!pendingItems.length) return [];
  const contextParts = [];
  if (pendingItems.some((item) => item.ask)) {
    const countsByPerson = new Map();
    for (const item of pendingItems) {
      const personCounts = countsByPerson.get(item.ask || 'the person') || { question: 0, request: 0, blocking: 0 };
      personCounts[item.kind] += 1;
      if (item.blocks) personCounts.blocking += 1;
      countsByPerson.set(item.ask || 'the person', personCounts);
    }
    const personTexts = [...countsByPerson].map(([personName, personCounts]) => `${personName} ${[personCounts.question ? countLabel(personCounts.question, 'question') : '', personCounts.request ? `${countLabel(personCounts.request, 'request')}${personCounts.blocking ? ` (${personCounts.blocking} blocking)` : ''}` : ''].filter(Boolean).join(', ')}`);
    contextParts.push(`Pending by who has to answer or do it: ${personTexts.join('; ')} (\`ai1 okf question list --ask <who>\`; when the person is about to write to them, offer to gather them in one message).`);
  }
  const orderedItems = [...pendingItems.filter((item) => item.blocks), ...pendingItems.filter((item) => !item.blocks)];
  contextParts.push('Open questions and requests (ask when it fits; an assumption holds until confirmed; a request that blocks something is chased first):', contextList(orderedItems.map((item) => `- ${item.id} ${item.ask ? `[${item.ask}] ` : ''}${shortenListTitle(item.text)}${item.blocks ? ` (blocks ${shortenListTitle(item.blocks)})` : ''}${item.status === 'assumed' ? ` (assumed: ${shortenListTitle(item.assumption.replace(/ \(\d{4}-\d{2}-\d{2}\)$/, ''))})` : ''}`), (leftOutCount) => `- ... and ${leftOutCount} more: \`ai1 okf question list\``, { shownAtMost: MAX_QUESTIONS }));
  return contextParts;
}

export default {
  id: MODULE_ID,
  event: 'SessionStart',
  feature: 'okf',
  description: 'Once the project context is started, has the agent ask before guessing what the bundle does not answer, and lists the project gaps; lists the open questions and requests and how many are pending with each person, started or not.',
  run({ hookInput, config, projectRoot, environment, homeDirectory }) {
    if (hookInput.source === 'resume') return allowDecision();
    const bundleDirectory = resolveBundleDirectory(projectRoot);
    if (!existsSync(join(bundleDirectory, 'index.md'))) return allowDecision();
    const stackCatalogPieceCount = buildStackCatalog(projectRoot, { environment: environment || process.env, ...(homeDirectory ? { homeDirectory } : {}) }).pieces.length;
    const gapMap = buildGapMap(bundleDirectory, { verifyCommands: config?.verify || [], stackCatalogPieceCount });
    if (!gapMap.started) {
      const openQuestionParts = describeOpenQuestions(gapMap.items);
      return openQuestionParts.length ? contextDecision(MODULE_ID, openQuestionParts) : allowDecision();
    }
    return contextDecision(MODULE_ID, [DOUBT_RULE, ...describeProjectContext(gapMap)]);
  },
};
