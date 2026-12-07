// `ai1 delegate`: a change to another repository made by a session started there (see
// src/delegate/delegate-session.mjs).
//   ai1 delegate --cwd <repo> (--brief <file> | "<task>") [--plan <plan.md>] [--design --joint <joint plan.md>] [--permission-mode <mode>] [--max-turns <n>] [--timeout <minutes>] [--claude-command "<cmd>"]
//     --plan: the approved plan this run builds; its grants for <repo> (push, run) go with it, unasked.
//   ai1 delegate --resume <session-id> [--allow-once "<command>"] [--permission-mode <mode>] "<the person's answer>" [--timeout <minutes>]
//   ai1 delegate allow <repo> --because "<the person's words>"   edits of <repo> allowed for this session
//   ai1 delegate show <session-id>                              the saved result of a delegation
//   ai1 delegate list                                           delegations of this machine, running ones included
// A delegated session (AI1_DELEGATION set) cannot delegate again: one level, the conversation in charge delegates.
// --claude-command (or AI1_CLAUDE_COMMAND): how to start Claude Code, default `claude`; a resume reuses it.
// The result is JSON on stdout (also saved under ai1's state directory, delegations/). The session that runs it is
// the caller: its id (CLAUDE_CODE_SESSION_ID) keys the state (CLAUDE_PROJECT_DIR is not set in a Bash call).

import { resolve } from 'node:path';
import { describeOwningRepository } from '../core/owning-repo.mjs';
import { DEFAULT_TIMEOUT_MINUTES, listDelegations, readDelegationRecord, resumeDelegation, startDelegation, closeDelegation, compactRecordForCaller } from '../delegate/delegate-session.mjs';
import { DEFAULT_HEARTBEAT_MINUTES, watchDelegations } from '../delegate/delegate-watch.mjs';
import { allowRepository } from '../delegate/delegate-state.mjs';
import { runExternalCommand } from '../session/fork-session.mjs';

export const DELEGATE_USAGE = 'usage: ai1 delegate --cwd <repo> (--brief <file> | "<task>") [--plan <plan.md>] [--design --joint <joint plan.md>] [--permission-mode <mode>] [--max-turns <n>] [--timeout <minutes>] [--effort <low|medium|high|xhigh|max>] [--model <model>] [--claude-command "<cmd>"] | --resume <session-id> [--allow-once "<command>"] [--permission-mode <mode>] "<answer>" | allow <repo> --because "<the person\'s words>" | show <session-id> | close <session-id> --because "<why>" | list | watch [--every <minutes>]';

const OPTIONS_WITH_VALUE = new Set(['--cwd', '--brief', '--plan', '--joint', '--permission-mode', '--max-turns', '--timeout', '--resume', '--allow-once', '--because', '--claude-command', '--every', '--effort', '--model']);

// Said to a delegated session that tries to delegate or fork: only the conversation in charge does.
export const ONE_LEVEL_REFUSAL = 'this is a delegated session (AI1_DELEGATION): it does not delegate or fork again. If the work needs a change in another repository, stop with status needs-input and the question `<repo> needs <the change>`; the conversation in charge delegates it.';

// The arguments that are not options or option values (the inline task or the answer).
function listPositionalArguments(commandArguments) {
  const positionalArguments = [];
  for (let argumentIndex = 0; argumentIndex < commandArguments.length; argumentIndex += 1) {
    const commandArgument = commandArguments[argumentIndex];
    if (OPTIONS_WITH_VALUE.has(commandArgument)) argumentIndex += 1;
    else if (!commandArgument.startsWith('--')) positionalArguments.push(commandArgument);
  }
  return positionalArguments;
}

export function runDelegateCommand(workingDirectory, commandArguments, { readOption, environment = process.env, runCommand = runExternalCommand, writeOutput = console.log, writeNotice = console.error }) {
  const callerSessionId = environment.CLAUDE_CODE_SESSION_ID || null;
  const [subcommandName, subcommandTarget] = commandArguments;
  const printJson = (resultValue) => writeOutput(JSON.stringify(resultValue, null, 2));
  if (subcommandName === 'list') {
    printJson(listDelegations({ environment }));
    return 0;
  }
  if (environment.AI1_DELEGATION && subcommandName !== 'show') throw new Error(ONE_LEVEL_REFUSAL);
  // A background tool call shorter than the run cuts it (seen 2026-11-30: killed at 30 minutes, exit 137).
  // The watch line goes with every run, not only in the skill: a conversation that loaded the skill before
  // `watch` existed keeps its old text (seen 2026-12-07: a run launched after the release was not watched).
  const noticeTimeout = (timeoutMinutes = Number(readOption('--timeout')) || DEFAULT_TIMEOUT_MINUTES) => writeNotice([
    `ai1 delegate: the run may take up to ${timeoutMinutes} minutes; give the tool call that runs it a longer timeout (${(timeoutMinutes + 5) * 60_000} ms) or it is cut before it ends.`,
    'Run it in the background and arm the Monitor tool with `ai1 delegate watch` (timeout 1800000 ms; re-arm it when it expires while the run goes on): each status change and a heartbeat every 15 minutes reach you; tell the person each in a sentence.',
  ].join('\n'));

  if (subcommandName === 'allow') {
    const becauseText = readOption('--because');
    if (!subcommandTarget || !becauseText) {
      writeOutput(DELEGATE_USAGE);
      return 1;
    }
    if (!callerSessionId) throw new Error('CLAUDE_CODE_SESSION_ID is not set: run this from the Claude Code session that should edit the repository');
    const repoRoot = describeOwningRepository(resolve(workingDirectory, subcommandTarget), workingDirectory)?.repoRoot;
    if (!repoRoot) throw new Error(`${subcommandTarget} is not inside a git repository`);
    allowRepository(callerSessionId, repoRoot, becauseText, environment);
    printJson({ allowed: repoRoot, because: becauseText, session_id: callerSessionId });
    return 0;
  }
  if (subcommandName === 'watch') {
    const everyText = readOption('--every');
    return watchDelegations({ callerSessionId, heartbeatMinutes: everyText === undefined || everyText === null ? DEFAULT_HEARTBEAT_MINUTES : Number(everyText), environment, writeLine: writeOutput });
  }
  if (subcommandName === 'close') {
    printJson(closeDelegation(subcommandTarget, readOption('--because'), environment));
    return 0;
  }
  if (subcommandName === 'show') {
    const delegationRecord = readDelegationRecord(subcommandTarget, environment);
    if (!delegationRecord) throw new Error(`no delegation ${subcommandTarget} recorded on this machine`);
    printJson(delegationRecord);
    return 0;
  }
  const positionalText = listPositionalArguments(commandArguments).join(' ').trim();
  if (readOption('--resume')) {
    noticeTimeout();
    printJson(compactRecordForCaller(resumeDelegation({ sessionId: readOption('--resume'), answerText: positionalText, allowOnceSubject: readOption('--allow-once'), permissionMode: readOption('--permission-mode'), timeoutMinutes: readOption('--timeout'), claudeCommand: readOption('--claude-command'), effort: readOption('--effort'), model: readOption('--model'), callerSessionId, environment, runCommand })));
    return 0;
  }
  if (readOption('--cwd')) {
    // `--design`: a design session for that repository's part of a joint plan (`--joint <plan.md>`).
    if (commandArguments.includes('--design') !== Boolean(readOption('--joint'))) throw new Error('--design and --joint <joint plan.md> go together');
    noticeTimeout();
    printJson(compactRecordForCaller(startDelegation({
      targetDirectory: resolve(workingDirectory, readOption('--cwd')),
      briefPath: readOption('--brief') ? resolve(workingDirectory, readOption('--brief')) : null,
      taskText: positionalText,
      jointPlanPath: readOption('--joint') ? resolve(workingDirectory, readOption('--joint')) : null,
      planPath: readOption('--plan') ? resolve(workingDirectory, readOption('--plan')) : null,
      permissionMode: readOption('--permission-mode'),
      maxTurns: readOption('--max-turns'),
      effort: readOption('--effort'),
      model: readOption('--model'),
      timeoutMinutes: readOption('--timeout'),
      claudeCommand: readOption('--claude-command'),
      callerSessionId,
      environment,
      runCommand,
    })));
    return 0;
  }
  writeOutput(DELEGATE_USAGE);
  return 1;
}
