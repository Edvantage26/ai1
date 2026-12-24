// commit-checker-start (SessionStart, feature `danger`): the repo has rules marked `"commit": true` and
// its committed checker (.ai1/hooks/check-rules.mjs) is older than this ai1's, so commits are checked by
// old code: the agent offers `ai1 rules install-hook`. Silent otherwise (no commit rules, no checker yet).

import { allowDecision, contextDecision } from '../core/hook-io.mjs';
import { readOutdatedCheckerNotice } from './commit-hook.mjs';

const MODULE_ID = 'commit-checker-start';

export default {
  id: MODULE_ID,
  event: 'SessionStart',
  feature: 'danger',
  description: 'Says at session start when the committed commit checker of the repo rules is older than this ai1\'s.',
  run({ projectRoot, config }) {
    const outdatedNotice = readOutdatedCheckerNotice(projectRoot, config);
    return outdatedNotice ? contextDecision(MODULE_ID, `ai1/${MODULE_ID}: ${outdatedNotice}`) : allowDecision();
  },
};
