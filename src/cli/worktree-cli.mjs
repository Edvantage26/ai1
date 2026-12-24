// `ai1 worktree <command>`: the engine behind the per-project worktree recipe.
//   create <name> [--mode auto|full|light|<extra>] [--base <branch>]
//   list [--size]
//   run <name> <command> [args]   setup, or a name from the recipe's `commands` (args fill {{args}} or are appended)
//   finish <name> [--merge] [--ack "<why no concept changes>"]
//   drop <name> --confirm [--discard-uncommitted]
// Every command takes --json. Runs from anywhere inside the repo or one of its worktrees.

import { existsSync } from 'node:fs';
import { createWorktree } from '../worktrees/worktree-create.mjs';
import { RECIPE_GAP_HINT, RECIPE_REVIEW_HINT, RECIPE_RELATIVE_PATH, RECIPE_STEP_COMMANDS } from '../worktrees/worktree-recipe.mjs';
import { listWorktrees, runWorktreeCommand, dropWorktree } from '../worktrees/worktree-ops.mjs';
import { finishWorktree } from '../worktrees/worktree-finish.mjs';
import { formatBytes } from '../worktrees/worktree-disk.mjs';

export const WORKTREE_USAGE = 'usage: ai1 worktree create <name> [--mode auto|full|light|<extra>] [--base <branch>] | list [--size] | run <name> <command> [args...] | finish <name> [--merge] [--ack "<reason>"] | drop <name> --confirm [--discard-uncommitted]  (all take --json)';

function describeCreated(created) {
  const trimmedText = created.trimmed.length
    ? created.trimmed.map((trimmedEntry) => `${trimmedEntry.path} ${trimmedEntry.strategy} (${formatBytes(trimmedEntry.bytes)})`).join(', ')
    : 'nothing';
  return [
    `worktree ${created.name} ready at ${created.path}`,
    `branch ${created.branch} from ${created.base} | mode ${created.mode} (${created.mode_reason}) | ${formatBytes(created.size_bytes)}${created.port ? ` | port ${created.port}` : ''}`,
    `trimmed: ${trimmedText}`,
    ...(created.plans_moved?.length ? [`plans moved into the worktree: ${created.plans_moved.map((planSlug) => `.ai1/work/${planSlug}`).join(', ')} (back to the main checkout on finish or drop)`] : []),
    ...(created.setup_commands.length ? [`next: ai1 worktree run ${created.name} setup  (${created.setup_commands.join(' && ')})`] : []),
    `enter it: EnterWorktree with path ${created.path} (or work with absolute paths under it)`,
    ...created.warnings.map((warningText) => `warning: ${warningText}`),
    ...(created.uncovered.length ? [`not covered by the recipe: ${created.uncovered.map((uncoveredPath) => `${uncoveredPath.path} (${uncoveredPath.reason})`).join(', ')}`] : []),
    ...(created.recipe_review ? describeRecipeReview(created.recipe_review) : (created.uncovered.length ? [RECIPE_GAP_HINT] : [])),
  ].join('\n');
}

// The first worktree of the repo: how the recipe is made, and what the agent does with it.
function describeRecipeReview(recipeReview) {
  const listOrNone = (listedItems) => (listedItems.length ? listedItems.join(', ') : 'none');
  const originText = recipeReview.status === 'project'
    ? `project recipe ${RECIPE_RELATIVE_PATH} on top of the basic one; it sets: ${listOrNone(recipeReview.project_fields)}`
    : `basic recipe, worked out from the repo (no ${RECIPE_RELATIVE_PATH})`;
  const heavyText = listOrNone(recipeReview.heavy.map((heavyEntry) => `${heavyEntry.path} ${heavyEntry.strategy}${heavyEntry.command ? ` (${heavyEntry.command})` : ''}`));
  return [
    `first worktree in this repo - recipe: ${originText}`,
    `  copy ${listOrNone(recipeReview.copy)} | heavy ${heavyText} | setup ${listOrNone(recipeReview.setup)} | pre-finish ${listOrNone(recipeReview.pre_finish)} | port ${recipeReview.port_env_file ?? 'none'} | finish ${recipeReview.finish_strategy}`,
    ...(recipeReview.redundant_fields.length ? [`  same as the basic recipe, can leave the project recipe: ${recipeReview.redundant_fields.join(', ')}`] : []),
    RECIPE_REVIEW_HINT,
  ];
}

function describeListed(listedWorktrees) {
  if (listedWorktrees.length === 0) return 'no worktrees (ai1 worktree create <name>)';
  return listedWorktrees.map((listedWorktree) => [
    `${listedWorktree.name}  ${listedWorktree.branch} <- ${listedWorktree.base}`,
    `ahead ${listedWorktree.ahead ?? '?'} behind ${listedWorktree.behind ?? '?'}`,
    listedWorktree.present ? (listedWorktree.uncommitted ? `${listedWorktree.uncommitted} uncommitted` : 'clean') : 'MISSING on disk',
    `mode ${listedWorktree.mode}`,
    ...(listedWorktree.port ? [`port ${listedWorktree.port}`] : []),
    ...(listedWorktree.size_bytes !== null ? [formatBytes(listedWorktree.size_bytes)] : []),
    ...(listedWorktree.last_run ? [`last ${listedWorktree.last_run.command}: exit ${listedWorktree.last_run.exit_code}`] : []),
  ].join(' | ')).join('\n');
}

// Returns { output, exitCode }; throws with a readable message on refusal.
export function runWorktreeCli(workingDirectory, commandArguments) {
  const [subcommandName, ...restArguments] = commandArguments;
  const readOption = (optionName) => {
    const optionIndex = restArguments.indexOf(optionName);
    return optionIndex >= 0 ? restArguments[optionIndex + 1] : undefined;
  };
  const optionsWithValue = new Set(['--mode', '--base', '--ack']);
  const positionalArguments = restArguments.filter((argumentText, argumentIndex) => !argumentText.startsWith('--') && !optionsWithValue.has(restArguments[argumentIndex - 1]));
  const wantsJson = restArguments.includes('--json');
  const respond = (resultValue, describeResult) => ({ output: wantsJson ? JSON.stringify(resultValue, null, 2) : describeResult(resultValue), exitCode: 0 });

  if (subcommandName === 'create') {
    if (!positionalArguments[0]) throw new Error('usage: ai1 worktree create <name> [--mode ...] [--base <branch>]');
    return respond(createWorktree(workingDirectory, positionalArguments[0], { mode: readOption('--mode'), base: readOption('--base'), sessionId: process.env.CLAUDE_CODE_SESSION_ID }), describeCreated);
  }
  if (subcommandName === 'list') return respond(listWorktrees(workingDirectory, { withSize: restArguments.includes('--size') }), describeListed);
  if (subcommandName === 'run') {
    const [worktreeName, commandName] = positionalArguments;
    if (!worktreeName || !commandName) throw new Error('usage: ai1 worktree run <name> <command> [args...]');
    const commandIndex = restArguments.indexOf(commandName, restArguments.indexOf(worktreeName) + 1);
    const extraArguments = restArguments.slice(commandIndex + 1).filter((argumentText) => argumentText !== '--json');
    const runResult = runWorktreeCommand(workingDirectory, worktreeName, commandName, { extraArguments });
    return {
      output: wantsJson ? JSON.stringify(runResult) : (runResult.exitCode === 0 ? `ai1: ${commandName} passed in ${worktreeName}` : `ai1: \`${runResult.failedCommand}\` failed (exit ${runResult.exitCode}) in ${worktreeName}${RECIPE_STEP_COMMANDS.includes(commandName) ? `\n${RECIPE_GAP_HINT}` : ''}`),
      exitCode: runResult.exitCode,
    };
  }
  if (subcommandName === 'finish') {
    if (!positionalArguments[0]) throw new Error('usage: ai1 worktree finish <name> [--merge] [--ack "<reason>"]');
    return respond(finishWorktree(workingDirectory, positionalArguments[0], { merge: restArguments.includes('--merge'), acknowledgement: readOption('--ack') }), (finishResult) => [
      `worktree ${finishResult.name} integrated into ${finishResult.base}:`,
      ...finishResult.steps.map((stepText) => `  - ${stepText}`),
      ...finishResult.notes.map((noteText) => `note: ${noteText}`),
      ...(finishResult.removed_ignored.length ? [`removed with it (ignored files): ${finishResult.removed_ignored.slice(0, 10).join(', ')}${finishResult.removed_ignored.length > 10 ? ', ...' : ''}`] : []),
      // finish itself exits 0; a shell left in the removed folder fails its next `pwd` (getcwd), which a
      // caller running the two together reports as exit 1.
      existsSync(workingDirectory)
        ? 'If this session was inside the worktree, leave it with ExitWorktree (keep).'
        : `This shell was inside the removed worktree: \`cd ${finishResult.main_root}\` (or ExitWorktree, keep) before anything else; until then a \`pwd\` fails with getcwd, which some callers show as exit 1 although the finish succeeded.`,
    ].join('\n'));
  }
  if (subcommandName === 'drop') {
    if (!positionalArguments[0]) throw new Error('usage: ai1 worktree drop <name> --confirm [--discard-uncommitted]');
    return respond(dropWorktree(workingDirectory, positionalArguments[0], {
      confirm: restArguments.includes('--confirm'), discardUncommitted: restArguments.includes('--discard-uncommitted'),
    }), (dropResult) => `worktree ${dropResult.name} dropped (branch ${dropResult.branch} deleted)${dropResult.bundlePath ? `; its commits are in ${dropResult.bundlePath} (git fetch <bundle> ${dropResult.branch})` : ''}${dropResult.storyboard ? `; ${dropResult.storyboard}` : ''}${dropResult.movedPlans.length ? `; plans moved to the main checkout: ${dropResult.movedPlans.join(', ')}` : ''}`);
  }
  return { output: WORKTREE_USAGE, exitCode: subcommandName ? 1 : 0 };
}
