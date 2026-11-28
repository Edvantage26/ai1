// maintenance-reminder (SessionStart, feature `maintenance`): one line with what ai1's periodic
// maintenance tasks (src/maintenance/maintenance-tasks.mjs `periodic`) found, only for the people who
// maintain ai1 in the repo. Each task runs its check at most every `everyDays` days and
// SESSIONS_BETWEEN_NOTICES session starts since it was last told, and is told only when it finds
// something. Records in .ai1/local/state.json `maintenance` (`sessionStarts`, `tasks.<id>.lastNotified`,
// which `ai1 maintain` shows). Replaces the built-in part of routine-notice (v0.69.0).

import { allowDecision, contextDecision } from '../core/hook-io.mjs';
import { isFeatureEnabled } from '../core/features.mjs';
import { isPersonMaintainer, readPersonState, writePersonState } from '../core/person-project.mjs';
import { MAINTENANCE_TASKS, SESSIONS_BETWEEN_NOTICES, isTaskMuted, readTaskSetting } from './maintenance-tasks.mjs';

const MODULE_ID = 'maintenance-reminder';
const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

function isTaskDue(taskRecord, maintenanceTask, sessionStartsCount, now) {
  if (!taskRecord?.lastNotified) return true;
  const daysSinceNotice = (now.getTime() - Date.parse(taskRecord.lastNotified)) / DAY_MILLISECONDS;
  return daysSinceNotice >= maintenanceTask.everyDays && sessionStartsCount - (taskRecord.sessionStartsAtNotice || 0) >= SESSIONS_BETWEEN_NOTICES;
}

export function runMaintenanceReminder({ hookInput = {}, config = {}, projectRoot, sharedRoot = projectRoot, now = new Date() }) {
  if (hookInput.source && !['startup', 'clear'].includes(hookInput.source)) return allowDecision();
  if (!isPersonMaintainer({ config, sharedRoot, projectRoot })) return allowDecision();
  const personState = readPersonState(sharedRoot);
  const maintenanceState = personState.maintenance && typeof personState.maintenance === 'object' ? personState.maintenance : {};
  const taskRecords = { ...maintenanceState.tasks };
  // Session starts are counted even when nothing is found, so "3 session starts since" holds.
  const sessionStartsCount = (maintenanceState.sessionStarts || 0) + 1;
  const foundTasks = [];
  for (const maintenanceTask of MAINTENANCE_TASKS.filter((candidateTask) => candidateTask.kind === 'periodic')) {
    if (!isFeatureEnabled(maintenanceTask.feature, config) || isTaskMuted(readTaskSetting(sharedRoot, maintenanceTask.id), now)) continue;
    if (!isTaskDue(taskRecords[maintenanceTask.id], maintenanceTask, sessionStartsCount, now)) continue;
    const taskSummary = maintenanceTask.check({ projectRoot, sharedRoot, config, now });
    if (!taskSummary) continue;
    taskRecords[maintenanceTask.id] = { ...taskRecords[maintenanceTask.id], lastNotified: now.toISOString(), sessionStartsAtNotice: sessionStartsCount };
    foundTasks.push({ id: maintenanceTask.id, summary: taskSummary });
  }
  writePersonState(sharedRoot, { ...personState, maintenance: { ...maintenanceState, sessionStarts: sessionStartsCount, tasks: taskRecords } });
  if (!foundTasks.length) return allowDecision();
  return contextDecision(MODULE_ID, `ai1/maintenance: for the person as maintainer of ai1 in this repo - ${foundTasks.map((foundTask) => `${foundTask.id}: ${foundTask.summary}`).join('; ')}. `
    + 'Tell the person in one line and offer to do it now. Not now: `ai1 maintain snooze <id>`; never: `ai1 maintain off <id>`.');
}

export default {
  id: MODULE_ID,
  event: 'SessionStart',
  feature: 'maintenance',
  description: 'Says in one line, to the people who maintain ai1 in the repo, what ai1\'s periodic maintenance tasks found (later entries left open for months, project requirements due for review).',
  run: runMaintenanceReminder,
};
