// `ai1 okf project ...`: the project context of the bundle (src/okf/okf-project.mjs) from the command
// line, called by /ai1:okf-interview-project and by hand. Question numbering and status are written
// only here.

import { basename } from 'node:path';
import { findRepoRoot } from '../cli/setup-repo.mjs';
import { findMainCheckout } from '../core/project-roots.mjs';
import { loadContacts, resolveQuestionAddressee } from '../messages/contacts.mjs';
import { loadHarnessConfig } from '../core/config.mjs';
import { resolveBundleDirectory } from './okf-bundle.mjs';
import { buildStackCatalog } from './okf-stack.mjs';
import {
  buildGapMap, initProjectContext, addQuestion, settleQuestion, listQuestions, listPendingQuestions, PROJECT_CATEGORIES,
  isProjectContextEnabled, PROJECT_CONTEXT_MODULE_ID,
} from './okf-project.mjs';

export const OKF_PROJECT_USAGE = 'ai1 okf project init [--title "..."] | gaps [--json] | question add [--about <category|concept.md>] [--ask <who>] "<question>" | question assume <id> "<assumption>" | question answer <id> "<answer>" [--to <concept>] | question list [--ask <who>] [--json]';
const OPTIONS_WITH_VALUE = new Set(['--title', '--about', '--to', '--ask']);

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
  lines.push(`Open questions: ${gapMap.questions.filter((question) => question.status === 'open').length} open, ${gapMap.questions.filter((question) => question.status === 'assumed').length} assumed`);
  return lines.join('\n');
}

// One line per question: id, status, who to ask and what it is about, the text and its assumption.
function formatQuestionLine(question) {
  const labels = [question.status, question.ask ? `ask ${question.ask}` : '', question.about].filter(Boolean).join(', ');
  return `${question.id} [${labels}] ${question.text}${question.status === 'assumed' && question.assumption ? ` (assumed: ${question.assumption})` : ''}`;
}

// Prints the result and returns the exit code.
export function runOkfProjectCommand(workingDirectory, commandArguments, writeOutput = console.log, writeError = console.error) {
  const projectRoot = findRepoRoot(workingDirectory);
  const bundleDirectory = resolveBundleDirectory(projectRoot);
  const { positionalArguments, options } = parseArguments(commandArguments);
  const [subcommandName, actionName, firstArgument] = positionalArguments;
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
    if (subcommandName === 'question') {
      if (actionName === 'add') {
        const addressee = options.ask ? resolveQuestionAddressee(loadContacts(projectRoot, findMainCheckout(projectRoot)), options.ask) : { name: '' };
        const { id } = addQuestion(bundleDirectory, { text: positionalArguments.slice(2).join(' '), about: options.about || '', ask: addressee.name });
        writeOutput(`${id}: open${addressee.name ? `, to ask ${addressee.name}` : ''}`);
        if (addressee.warning) writeOutput(`note: ${addressee.warning}`);
        return 0;
      }
      if (actionName === 'assume' || actionName === 'answer') {
        const settledText = positionalArguments.slice(3).join(' ');
        const { id, previousAssumption } = settleQuestion(bundleDirectory, firstArgument, { status: actionName === 'assume' ? 'assumed' : 'answered', text: settledText, where: options.to || '' });
        writeOutput(`${id}: ${actionName === 'assume' ? 'assumed' : 'answered'}`);
        if (previousAssumption) writeOutput(`the work went on assuming: ${previousAssumption}. If the answer differs, review what was built on it.`);
        return 0;
      }
      if (actionName === 'list') {
        const questions = options.ask ? listPendingQuestions(bundleDirectory, { ask: options.ask }) : listQuestions(bundleDirectory);
        if (options.json) printJson(questions);
        else writeOutput(questions.map(formatQuestionLine).join('\n') || (options.ask ? `nothing pending to ask ${options.ask}` : 'no questions'));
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
