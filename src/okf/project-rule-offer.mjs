// project-rule-offer (UserPromptSubmit, feature `okf`): when the person repeats or corrects how work is
// done in this project ("ya te lo he dicho", "como te dije", "a partir de ahora", "I told you"), tells the
// agent to offer, in one line after doing what was asked, adding it to CLAUDE.md as a project rule. A
// correction left in one conversation has to be repeated in the next one; a line in CLAUDE.md reaches
// every session. Repetition is checked against this repo's past sessions (`ai1 reuse search`) and cited
// as evidence. Nothing is written without a yes. "Never again" corrections stay with rule-offer (guard rules).

import { allowDecision, contextDecision } from '../core/hook-io.mjs';
import { isLastingCorrection } from '../guards/rule-offer.mjs';

const MODULE_ID = 'project-rule-offer';

// Phrases of a repeated instruction or a change of direction meant to last, in Spanish and English.
// Kept narrow: "siempre" or "genérico" alone are too often about the product, not about the agent.
const REPEATED_DIRECTION_PATTERNS = [
  /\b(?:ya )?te lo (?:he )?(?:dicho|repetido|explicado)\b/i,
  /\bya te (?:lo )?(?:dije|expliqué|explique|pedí|pedi)\b/i,
  /\bcomo te (?:he )?(?:dicho|dije|expliqué|explique|pedí|pedi)\b/i,
  /\bte lo repito\b/i,
  /\bpor (?:enésima|enesima|tercera|cuarta) vez\b/i,
  /\botra vez (?:lo mismo|con lo mismo|igual)\b/i,
  /\b(?:a partir de ahora|de ahora en adelante)\b/i,
  /\ben este (?:proyecto|repo|repositorio) (?:siempre|nunca|no se|se hace|hay que)\b/i,
  /\bI(?:'ve| have)? (?:already )?told you\b/i,
  /\bas I (?:already )?(?:said|told you|asked)\b/i,
  /\bI keep (?:telling|saying|asking)\b/i,
  /\bfor the (?:nth|third|fourth|last) time\b/i,
  /\b(?:from now on|going forward)\b/i,
  /\bin this (?:project|repo|repository) we (?:always|never)\b/i,
];

export const PROJECT_RULE_OFFER_TEXT = 'ai1/project-rule-offer: the person is repeating or correcting how work is done here. Do what they asked first. '
  + 'Then, only if it is a lasting rule of this project (how problems, solutions, code or tools are approached here), not something about this task alone: '
  + 'run `ai1 reuse search "<3-5 keywords of the rule>"` to see whether they asked it in past sessions of this repo, '
  + 'and offer in one line at the end to add it to CLAUDE.md as a project rule, citing the past sessions found as evidence; write nothing without their yes. '
  + 'On a yes: one line in the rules section of CLAUDE.md (the rule and, in a few words, why); a longer why or context goes to a decision concept of the knowledge bundle, linked from that line. '
  + 'If CLAUDE.md or the bundle already says it, say so, follow it, and offer to make its wording clearer instead. '
  + 'Not CLAUDE.md: a command or an edit that must never happen goes to a guard rule (/ai1:danger-write-rule); how an ai1 skill works, to a customization (/ai1:core-customize-skill); '
  + 'a preference of the person in every project, to their own user-level CLAUDE.md, offered as such.';

export function isRepeatedDirection(promptText) {
  const text = String(promptText || '');
  if (isLastingCorrection(text)) return false;
  return REPEATED_DIRECTION_PATTERNS.some((directionPattern) => directionPattern.test(text));
}

export default {
  id: MODULE_ID,
  event: 'UserPromptSubmit',
  feature: 'okf',
  description: 'When the person repeats or corrects how work is done in the project, has the agent offer to add it to CLAUDE.md as a project rule.',
  run({ hookInput }) {
    const promptText = hookInput.prompt;
    if (typeof promptText !== 'string' || promptText.trim().startsWith('/')) return allowDecision();
    return isRepeatedDirection(promptText) ? contextDecision(MODULE_ID, PROJECT_RULE_OFFER_TEXT) : allowDecision();
  },
};
