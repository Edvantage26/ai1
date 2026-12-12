// `ai1 okf project ...`: the project context of the bundle (src/okf/okf-project.mjs) from the command
// line, called by /ai1:okf-interview-project and by hand. Also `ai1 okf question|request ...`, the same
// subcommands without `project`. The numbering and status of questions and requests are written only
// here.

import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findNewerInstalledVersion } from '../core/stable-launcher.mjs';
import { findRepoRoot } from '../cli/setup-repo.mjs';
import { findMainCheckout } from '../core/project-roots.mjs';
import { loadContacts, resolveQuestionAddressee } from '../messages/contacts.mjs';
import { loadHarnessConfig } from '../core/config.mjs';
import { resolveBundleDirectory } from './okf-bundle.mjs';
import { buildStackCatalog } from './okf-stack.mjs';
import {
  buildGapMap, initProjectContext, addQuestion, addRequest, settleQuestion, closeRequest, listQuestionsAndRequests, listPendingItems, PROJECT_CATEGORIES,
  isProjectContextEnabled, PROJECT_CONTEXT_MODULE_ID,
} from './okf-project.mjs';

export const OKF_PROJECT_USAGE = 'ai1 okf project init [--title "..."] | gaps [--json] | ai1 okf question add [--about <category|concept.md>] [--ask <who>] "<question>" | question assume <id> "<assumption>" | question answer <id> "<answer>" [--to <concept>] | request add --ask <who> [--about <category|concept.md>] [--blocks "<what>"] "<request>" | request done <id> "<note>" [--to <concept>] | request cancel <id> "<why>" | question|request list [--ask <who>] [--json] (both kinds)';
const OPTIONS_WITH_VALUE = new Set(['--title', '--about', '--to', '--ask', '--blocks']);

function parseArguments(commandArguments) {
  const positionalArguments = [];
  const options = {};
  for (let argumentIndex = 0; argumentIndex < commandArguments.length; argumentIndex += 1) {
    const commandArgument = commandArguments[argumentIndex];
    if (OPTIONS_WITH_VALUE.has(commandArgument)) {
      options[commandArgument.slice(2)] = commandArguments[argumentIndex + 1] ?? '';
      argumentIndex += 1;
    } else if (commandArgument.startsWith('--')) {
      options[commandArgument.slice(2)] = true;
    } else {
      positionalArguments.push(commandArgument);
    }
  }
  return { positionalArguments, options };
}

function readVerifyCommands(projectRoot) {
  const loadedConfig = loadHarnessConfig(projectRoot);
  return loadedConfig.status === 'ok' ? loadedConfig.config.verify || [] : [];
}

// The commands still run by hand when the repo switched the project context off; they say so once.
function describeModuleOff(projectRoot) {
  const loadedConfig = loadHarnessConfig(projectRoot);
  if (loadedConfig.status !== 'ok' || isProjectContextEnabled(loadedConfig.config)) return null;
  return `note: the project context is off in this repo (\`modules.${PROJECT_CONTEXT_MODULE_ID}: false\` in .ai1/config.json): nothing about it runs on its own; do not offer the interview.`;
}

export function formatGapMap(gapMap) {
  const statusMarks = { clear: '✓', partial: '~', missing: '✗' };
  const lines = [
    `Project context: ${gapMap.product ? `Product concept ${gapMap.product}` : 'no Product concept yet (ai1 okf project init)'}`,
    ...gapMap.categories.map((projectCategory) => `  ${statusMarks[projectCategory.status]} ${projectCategory.label}: ${projectCategory.status}${projectCategory.why ? ` (${projectCategory.why})` : ''}`),
  ];
  if (gapMap.others.length) lines.push(`warning: several Product concepts; using ${gapMap.product}, not ${gapMap.others.join(', ')}`);
  lines.push(`Open questions: ${gapMap.questions.filter((question) => question.status === 'open').length} open, ${gapMap.questions.filter((question) => question.status === 'assumed').length} assumed; open requests: ${gapMap.items.filter((item) => item.kind === 'request' && item.status === 'open').length}`);
  return lines.join('\n');
}

// One line per question or request: id, status, who it is for, what it is about and what it blocks,
// the text, and its assumption or how it was closed.
function formatItemLine(item) {
  const labels = [item.status, item.ask ? `ask ${item.ask}` : '', item.about, item.blocks ? `blocks ${item.blocks}` : ''].filter(Boolean).join(', ');
  const notes = [item.status === 'assumed' && item.assumption ? `assumed: ${item.assumption}` : '', item.done ? `done: ${item.done}` : '', item.canceled ? `canceled: ${item.canceled}` : ''].filter(Boolean);
  return `${item.id} [${labels}] ${item.text}${notes.length ? ` (${notes.join('; ')})` : ''}`;
}

// `--ask` matched to the project's contacts; prints the note when it is not one.
function resolveAddressee(projectRoot, askedName, writeOutput) {
  if (!askedName) return '';
  const addressee = resolveQuestionAddressee(loadContacts(projectRoot, findMainCheckout(projectRoot)), askedName);
  if (addressee.warning) writeOutput(`note: ${addressee.warning}`);
  return addressee.name;
}

// Prints the result and returns the exit code.
// This copy of ai1, in the plugin cache `<versions>/<version>/` when installed.
const RUNNING_PLUGIN_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '');

// The commands that write the bundle; the format they write is the running version's.
function isWritingCommand(subcommandName, actionName) {
  return subcommandName === 'init' || (subcommandName === 'question' && ['add', 'assume', 'answer'].includes(actionName)) || (subcommandName === 'request' && ['add', 'done', 'cancel'].includes(actionName));
}

export function runOkfProjectCommand(workingDirectory, commandArguments, writeOutput = console.log, writeError = console.error, { pluginRoot = RUNNING_PLUGIN_ROOT } = {}) {
  const projectRoot = findRepoRoot(workingDirectory);
  const bundleDirectory = resolveBundleDirectory(projectRoot);
  const { positionalArguments, options } = parseArguments(commandArguments);
  const [subcommandName, actionName, firstArgument] = positionalArguments;
  // A conversation started before an update keeps running its own, older ai1: say so before it writes
  // the bundle in an older format (seen 2026-12-12: a 0.70.1 conversation wrote the removed layout).
  const newerVersion = isWritingCommand(subcommandName, actionName) ? findNewerInstalledVersion(pluginRoot) : null;
  if (newerVersion) writeError(`ai1: warning: this conversation runs ai1 ${basename(pluginRoot)}, older than the installed ${newerVersion}, so it writes the bundle in that older format. Tell the person, and restart the conversation (a new one, or resume it after a restart of Claude Code) before writing more.`);
  const printJson = (value) => writeOutput(JSON.stringify(value, null, 2));
  try {
    if (subcommandName === 'init') {
      const writtenPaths = initProjectContext(bundleDirectory, { projectTitle: options.title || basename(projectRoot) });
      writeOutput(writtenPaths.map((writtenPath) => `wrote ${writtenPath}`).join('\n') || 'nothing to write: the project context is already there');
      return 0;
    }
    if (subcommandName === 'gaps') {
      const gapMap = buildGapMap(bundleDirectory, { verifyCommands: readVerifyCommands(projectRoot), stackCatalogPieceCount: buildStackCatalog(projectRoot).pieces.length });
      const moduleOffNote = describeModuleOff(projectRoot);
      if (options.json) printJson({ ...gapMap, enabled: !moduleOffNote });
      else writeOutput([moduleOffNote, formatGapMap(gapMap)].filter(Boolean).join('\n'));
      return 0;
    }
    if ((subcommandName === 'question' || subcommandName === 'request') && actionName === 'list') {
      const items = options.ask ? listPendingItems(bundleDirectory, { ask: options.ask }) : listQuestionsAndRequests(bundleDirectory);
      if (options.json) printJson(items);
      else writeOutput(items.map(formatItemLine).join('\n') || (options.ask ? `nothing pending with ${options.ask}` : 'no questions or requests'));
      return 0;
    }
    if (subcommandName === 'request') {
      if (actionName === 'add') {
        const itemLines = [];
        const askedName = resolveAddressee(projectRoot, options.ask, (noteLine) => itemLines.push(noteLine));
        const { id } = addRequest(bundleDirectory, { text: positionalArguments.slice(2).join(' '), about: options.about || '', ask: askedName, blocks: options.blocks || '' });
        writeOutput([`${id}: open, asked of ${askedName}${options.blocks ? `, blocks ${options.blocks}` : ''}`, ...itemLines].join('\n'));
        return 0;
      }
      if (actionName === 'done' || actionName === 'cancel') {
        const { id } = closeRequest(bundleDirectory, firstArgument, { status: actionName === 'done' ? 'done' : 'canceled', text: positionalArguments.slice(3).join(' '), where: options.to || '' });
        writeOutput(`${id}: ${actionName === 'done' ? 'done' : 'canceled'}`);
        return 0;
      }
    }
    if (subcommandName === 'question') {
      if (actionName === 'add') {
        const itemLines = [];
        const askedName = resolveAddressee(projectRoot, options.ask, (noteLine) => itemLines.push(noteLine));
        const { id } = addQuestion(bundleDirectory, { text: positionalArguments.slice(2).join(' '), about: options.about || '', ask: askedName });
        writeOutput([`${id}: open${askedName ? `, to ask ${askedName}` : ''}`, ...itemLines].join('\n'));
        return 0;
      }
      if (actionName === 'assume' || actionName === 'answer') {
        const settledText = positionalArguments.slice(3).join(' ');
        const { id, previousAssumption } = settleQuestion(bundleDirectory, firstArgument, { status: actionName === 'assume' ? 'assumed' : 'answered', text: settledText, where: options.to || '' });
        writeOutput(`${id}: ${actionName === 'assume' ? 'assumed' : 'answered'}`);
        if (previousAssumption) writeOutput(`the work went on assuming: ${previousAssumption}. If the answer differs, review what was built on it.`);
        return 0;
      }
    }
  } catch (commandFailure) {
    writeError(`ai1 okf project: ${commandFailure.message}`);
    return 1;
  }
  writeError(`usage: ${OKF_PROJECT_USAGE}\ncategories: ${PROJECT_CATEGORIES.map((projectCategory) => projectCategory.id).join(', ')}`);
  return 2;
}
