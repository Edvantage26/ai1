// child-plugin-offer (SessionStart, feature `core`, person only): in a repo with a frontend where the
// design feature is on and the ai1-design plugin is neither enabled nor declined here, tells the agent
// to offer it to the person once, in one line: `ai1 plugin enable design` switches it on for this repo,
// `ai1 plugin disable design` declines it (a `false` in the repo's settings ends the offer). A user-level
// `false` never counts as a decline: it is how `enable` keeps the plugin off in other repos.

import { allowDecision, contextDecision } from './hook-io.mjs';
import { isFeatureEnabled } from './features.mjs';
import { DESIGN_CHILD_PLUGIN, isChildPluginEnabled, readRepoChildPluginValue } from './child-plugins.mjs';
import { repoHasFrontend } from '../cli/feature-recommendations.mjs';

const MODULE_ID = 'child-plugin-offer';

export function designPluginOfferText() {
  return `ai1-design: this repo has a frontend, and the design and storyboard skills (/ai1-design:design-gather-brand, /ai1-design:design-review-usability, /ai1-design:storyboard-record-flow) and their hooks come in the ai1-design plugin, not switched on here. Offer it to the person once, in one line: \`ai1 plugin enable design\` switches it on for this repo (installed once for the person, off in their other repos; then /reload-plugins), \`ai1 plugin disable design\` and it is not offered here again.`;
}

export default {
  id: MODULE_ID,
  event: 'SessionStart',
  feature: 'core',
  personOnly: true,
  description: 'In a repo with a frontend, offers the ai1-design plugin until it is switched on or declined there.',
  run({ hookInput, config, projectRoot, environment, homeDirectory }) {
    if (hookInput.source === 'resume' || !isFeatureEnabled('design', config)) return allowDecision();
    if (readRepoChildPluginValue(DESIGN_CHILD_PLUGIN, projectRoot) !== undefined) return allowDecision();
    if (isChildPluginEnabled(DESIGN_CHILD_PLUGIN, projectRoot, { environment, homeDirectory })) return allowDecision();
    return repoHasFrontend(projectRoot) ? contextDecision(MODULE_ID, designPluginOfferText()) : allowDecision();
  },
};
