import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateRecipe, loadRecipe, listUnknownRecipeFields, DEFAULT_RECIPE, RECIPE_RELATIVE_PATH } from '../src/worktrees/worktree-recipe.mjs';
import { createWorktree, decideMode, UNCOVERED_FOLDER_BYTES } from '../src/worktrees/worktree-create.mjs';
import { readWorktreeState } from '../src/worktrees/worktree-state.mjs';
import { listWorktrees, runWorktreeCommand, dropWorktree, applyCommandArguments, listUncommittedPaths } from '../src/worktrees/worktree-ops.mjs';
import { finishWorktree } from '../src/worktrees/worktree-finish.mjs';
import { runWorktreeCli } from '../src/cli/worktree-cli.mjs';
import { ensureWorkDirectoryIgnored } from '../src/sizing/sizing-work.mjs';
import { integratedFileMatcher } from '../src/worktrees/worktree-integrations.mjs';
import { listSessionChangedCode } from '../src/verify/verify-gate.mjs';
import { runHookEvent } from '../src/core/dispatcher.mjs';
import { pickWorktreePort, writeEnvVariables, listListeningPorts } from '../src/worktrees/worktree-ports.mjs';
import { createTemporaryProject } from './helpers.mjs';

const readJson = (relativePath) => JSON.parse(readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8'));

function runGit(repoRoot, gitArguments) {
  return execFileSync('git', ['-C', repoRoot, ...gitArguments], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

const TEST_RECIPE = {
  copy: ['.env'],
  heavy: [
    { path: 'node_modules', strategy: 'regenerate', command: 'npm ci' },
    { path: 'data/models', strategy: 'share' },
    { path: 'assets/video', strategy: 'exclude' },
  ],
  modes: { 'source-only': { sparse_exclude: ['assets'], skip_setup: true } },
  port: { env_file: '.env', variables: ['PORT', 'VITE_PORT'], range: [12000, 12999] },
  setup: ['npm ci'],
};

// A repo with a recipe: tracked src/ and assets/video (heavy), ignored .env, node_modules and data/models.
function createRecipeRepo(recipe = TEST_RECIPE) {
  const mainRoot = realpathSync(mkdtempSync(join(tmpdir(), 'ai1-wt-')));
  mkdirSync(join(mainRoot, '.claude', 'skills', 'worktree'), { recursive: true });
  writeFileSync(join(mainRoot, RECIPE_RELATIVE_PATH), JSON.stringify(recipe));
  writeFileSync(join(mainRoot, '.gitignore'), '.env\nnode_modules/\ndata/\n.claude/worktrees/\n');
  mkdirSync(join(mainRoot, 'src'));
  writeFileSync(join(mainRoot, 'src', 'app.js'), 'console.log(1);\n');
  mkdirSync(join(mainRoot, 'assets', 'video'), { recursive: true });
  writeFileSync(join(mainRoot, 'assets', 'video', 'clip.mp4'), 'v'.repeat(3000));
  writeFileSync(join(mainRoot, 'assets', 'logo.svg'), '<svg/>');
  runGit(mainRoot, ['init', '-q', '-b', 'main']);
  runGit(mainRoot, ['add', '.']);
  runGit(mainRoot, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  writeFileSync(join(mainRoot, '.env'), 'API_URL=http://localhost\nPORT=3000\n');
  mkdirSync(join(mainRoot, 'node_modules', 'left-pad'), { recursive: true });
  writeFileSync(join(mainRoot, 'node_modules', 'left-pad', 'index.js'), 'm'.repeat(1000));
  mkdirSync(join(mainRoot, 'data', 'models'), { recursive: true });
  writeFileSync(join(mainRoot, 'data', 'models', 'model.bin'), 'd'.repeat(5000));
  return mainRoot;
}

const PLENTY_OF_DISK = { freeBytes: 1e12, totalBytes: 2e12 };

test('recipe: the shipped template is valid and has no unknown fields', () => {
  const templateRecipe = readJson('templates/worktree-skill/recipe.json');
  assert.deepEqual(validateRecipe(templateRecipe), []);
  assert.deepEqual(listUnknownRecipeFields(templateRecipe), []);
});

test('recipe: the schema documents every field the validator knows', () => {
  const schemaFields = Object.keys(readJson('schema/worktree-recipe.schema.json').properties);
  for (const fieldName of [...Object.keys(DEFAULT_RECIPE), '$schema', 'caches', 'slots']) assert.ok(schemaFields.includes(fieldName), fieldName);
  assert.deepEqual(listUnknownRecipeFields(Object.fromEntries(schemaFields.map((fieldName) => [fieldName, null]))), []);
});

test('recipe: invalid recipes are reported with a readable reason', () => {
  assert.match(validateRecipe([]).join(), /JSON object/);
  assert.match(validateRecipe({ version: 2 }).join(), /version/);
  assert.match(validateRecipe({ heavy: [{ path: 'x', strategy: 'zip' }] }).join(), /heavy\[0\]\.strategy/);
  assert.match(validateRecipe({ heavy: [{ path: 'node_modules', strategy: 'regenerate' }] }).join(), /command/);
  assert.match(validateRecipe({ modes: { full: {} } }).join(), /built in/);
  assert.match(validateRecipe({ default_mode: 'tiny' }).join(), /default_mode/);
  assert.deepEqual(validateRecipe({ default_mode: 'tiny', modes: { tiny: { sparse_exclude: ['assets'] } } }), []);
  assert.match(validateRecipe({ port: { env_file: '.env', variables: [] } }).join(), /port.variables/);
  assert.match(validateRecipe({ port: { env_file: '.env', variables: ['PORT'], range: [80, 90] } }).join(), /port.range/);
  assert.match(validateRecipe({ commands: { build: 3 } }).join(), /commands/);
  assert.match(validateRecipe({ finish: { strategy: 'squash' } }).join(), /finish.strategy/);
  assert.match(validateRecipe({ disk_margin_percent: 100 }).join(), /disk_margin_percent/);
});

test('recipe: load merges defaults and warns about unknown and planned fields', () => {
  const repoRoot = createTemporaryProject();
  assert.equal(loadRecipe(repoRoot).status, 'basic');
  mkdirSync(join(repoRoot, '.claude', 'skills', 'worktree'), { recursive: true });
  writeFileSync(join(repoRoot, RECIPE_RELATIVE_PATH), '{ nope');
  assert.equal(loadRecipe(repoRoot).status, 'invalid');
  writeFileSync(join(repoRoot, RECIPE_RELATIVE_PATH), JSON.stringify({ copy: ['.env'], finish: { strategy: 'merge' }, caches: [], teleport: 1 }));
  const loadedRecipe = loadRecipe(repoRoot);
  assert.equal(loadedRecipe.status, 'project');
  assert.deepEqual(loadedRecipe.recipe.copy, ['.env']);
  assert.equal(loadedRecipe.recipe.branch_prefix, 'wt/');
  assert.deepEqual(loadedRecipe.recipe.finish, { strategy: 'merge', allow_merge: true, dirty_base_paths_ok: [] });
  assert.equal(loadedRecipe.warnings.length, 2);
});

test('create full: everything is there, the port is written and the state recorded', () => {
  const mainRoot = createRecipeRepo();
  const created = createWorktree(mainRoot, 'feature-a', { mode: 'full' });
  const worktreePath = join(mainRoot, '.claude', 'worktrees', 'feature-a');
  assert.equal(created.path, worktreePath);
  assert.equal(created.branch, 'wt/feature-a');
  assert.equal(created.base, 'main');
  assert.equal(created.mode, 'full');
  assert.ok(existsSync(join(worktreePath, 'assets', 'video', 'clip.mp4')));
  assert.ok(existsSync(join(worktreePath, 'node_modules', 'left-pad', 'index.js')));
  assert.ok(lstatSync(join(worktreePath, 'data', 'models')).isDirectory());
  assert.ok(created.port >= 12000 && created.port <= 12999);
  assert.equal(readFileSync(join(worktreePath, '.env'), 'utf8'), `API_URL=http://localhost\nPORT=${created.port}\nVITE_PORT=${created.port}\n`);
  assert.equal(readFileSync(join(mainRoot, '.env'), 'utf8'), 'API_URL=http://localhost\nPORT=3000\n', 'the main checkout keeps its env');
  assert.deepEqual(created.setup_commands, ['npm ci']);
  assert.equal(readWorktreeState(join(mainRoot, '.git'), 'feature-a').port, created.port);
  assert.equal(runGit(worktreePath, ['status', '--porcelain']), '');
  assert.throws(() => createWorktree(mainRoot, 'feature-a', { mode: 'full' }), /already exists/);
});

test('create light: tracked heavy excluded, ignored heavy shared or left to regenerate, git status clean', () => {
  const mainRoot = createRecipeRepo();
  const created = createWorktree(mainRoot, 'feature-b', { mode: 'light' });
  const worktreePath = created.path;
  assert.equal(existsSync(join(worktreePath, 'assets', 'video')), false);
  assert.ok(existsSync(join(worktreePath, 'assets', 'logo.svg')));
  assert.ok(lstatSync(join(worktreePath, 'data', 'models')).isSymbolicLink());
  assert.equal(readFileSync(join(worktreePath, 'data', 'models', 'model.bin'), 'utf8').length, 5000);
  assert.equal(existsSync(join(worktreePath, 'node_modules')), false);
  assert.deepEqual(created.setup_commands, ['npm ci']);
  assert.deepEqual(created.trimmed.map((trimmedEntry) => trimmedEntry.path).sort(), ['assets/video', 'data/models', 'node_modules']);
  assert.equal(runGit(worktreePath, ['status', '--porcelain']), '');
  assert.equal(runGit(mainRoot, ['status', '--porcelain']), '', 'sparse-checkout stays in the worktree');
});

test('create with an extra mode applies its excludes and skips setup', () => {
  const mainRoot = createRecipeRepo();
  const created = createWorktree(mainRoot, 'look', { mode: 'source-only' });
  assert.equal(existsSync(join(created.path, 'assets')), false);
  assert.ok(existsSync(join(created.path, 'src', 'app.js')));
  assert.deepEqual(created.setup_commands, ['npm ci'], 'regenerate still listed, setup skipped');
});

test('create auto: full when it fits, trims the largest space-saving path first when it does not', () => {
  const mainRoot = createRecipeRepo();
  const roomy = createWorktree(mainRoot, 'roomy', { mode: 'auto', diskSpace: PLENTY_OF_DISK, copyOnWrite: false });
  assert.equal(roomy.mode, 'full');
  const fullBytes = 3000 + 6 + 1000 + 5000;
  const tight = createWorktree(mainRoot, 'tight', { mode: 'auto', copyOnWrite: false, diskSpace: { freeBytes: 150000 + fullBytes - 4000, totalBytes: 1000000 } });
  assert.equal(tight.mode, 'light');
  assert.deepEqual(tight.trimmed.map((trimmedEntry) => trimmedEntry.path), ['data/models'], 'one trim is enough; regenerate saves nothing');
  assert.ok(existsSync(join(tight.path, 'assets', 'video', 'clip.mp4')));
  const cow = createWorktree(mainRoot, 'cow', { mode: 'auto', copyOnWrite: true, diskSpace: { freeBytes: 0, totalBytes: 1000000 } });
  assert.equal(cow.mode, 'full');
});

test('decideMode reports when even trimming everything may not fit', () => {
  const heavyEntries = [{ path: 'big', effectiveStrategy: 'exclude', bytes: 10 }];
  const decision = decideMode({ requestedMode: 'auto', recipe: { disk_margin_percent: 10 }, heavyEntries, neededFullBytes: 1000, diskSpace: { freeBytes: 500, totalBytes: 1000 }, copyOnWrite: false });
  assert.equal(decision.mode, 'light');
  assert.match(decision.reason, /may still not fit/);
  assert.equal(decideMode({ requestedMode: 'auto', recipe: { disk_margin_percent: 10 }, heavyEntries, neededFullBytes: 1, diskSpace: null, copyOnWrite: false }).mode, 'light');
});

test('create refuses bad names, unknown modes and undoes a failed creation', () => {
  const mainRoot = createRecipeRepo();
  assert.throws(() => createWorktree(mainRoot, 'Bad Name'), /invalid worktree name/);
  assert.throws(() => createWorktree(mainRoot, 'x', { mode: 'huge' }), /unknown mode/);
  assert.throws(() => createWorktree(mainRoot, 'x', { base: 'no-such-branch' }));
  assert.equal(runGit(mainRoot, ['branch', '--list', 'wt/x']), '');
  assert.throws(() => createWorktree(createTemporaryProject(), 'x'), /not inside a git repository|no worktree recipe/);
});

function commitInWorktree(worktreePath, fileName, fileText) {
  writeFileSync(join(worktreePath, fileName), fileText);
  runGit(worktreePath, ['add', fileName]);
  runGit(worktreePath, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', `change ${fileName}`]);
}

test('list shows each worktree with ahead/behind, uncommitted count and optional size', () => {
  const mainRoot = createRecipeRepo();
  const created = createWorktree(mainRoot, 'listed', { mode: 'light' });
  commitInWorktree(created.path, 'feature.js', 'x\n');
  writeFileSync(join(created.path, 'scratch.txt'), 'wip\n');
  const [listedWorktree] = listWorktrees(created.path, { withSize: true });
  assert.equal(listedWorktree.name, 'listed');
  assert.equal(listedWorktree.ahead, 1);
  assert.equal(listedWorktree.behind, 0);
  assert.equal(listedWorktree.uncommitted, 1);
  assert.ok(listedWorktree.size_bytes > 0);
  assert.equal(listWorktrees(mainRoot)[0].size_bytes, null);
});

test('run executes recipe commands in the worktree with env, port and placeholders, and records the run', () => {
  const mainRoot = createRecipeRepo({ ...TEST_RECIPE, env: { OUT_DIR: '{{repo_parent}}/out/{{name}}' }, commands: { dev: 'serve --port {{port}}', 'pre-finish': ['lint', 'test'] } });
  const created = createWorktree(mainRoot, 'runner', { mode: 'light' });
  const executedCommands = [];
  const recordCommand = (commandText, workingDirectory, commandEnvironment) => {
    executedCommands.push({ commandText, workingDirectory, outDir: commandEnvironment.OUT_DIR, port: commandEnvironment.PORT, worktree: commandEnvironment.AI1_WORKTREE });
    return commandText === 'test' ? 3 : 0;
  };
  assert.deepEqual(runWorktreeCommand(mainRoot, 'runner', 'dev', { runCommand: recordCommand }), { exitCode: 0, failedCommand: null });
  assert.deepEqual(executedCommands[0], { commandText: `serve --port ${created.port}`, workingDirectory: created.path, outDir: join(mainRoot, '..', 'out', 'runner'), port: String(created.port), worktree: 'runner' });
  assert.deepEqual(runWorktreeCommand(mainRoot, 'runner', 'pre-finish', { runCommand: recordCommand }), { exitCode: 3, failedCommand: 'test' });
  assert.equal(readWorktreeState(join(mainRoot, '.git'), 'runner').last_run.exit_code, 3);
  runWorktreeCommand(mainRoot, 'runner', 'setup', { runCommand: recordCommand });
  assert.equal(executedCommands.at(-1).commandText, 'npm ci');
  assert.throws(() => runWorktreeCommand(mainRoot, 'runner', 'deploy', { runCommand: recordCommand }), /no command "deploy"/);
  runWorktreeCommand(mainRoot, 'runner', 'dev', { runCommand: recordCommand, extraArguments: ['--host', 'my host'] });
  assert.equal(executedCommands.at(-1).commandText, `serve --port ${created.port} --host 'my host'`);
  assert.equal(applyCommandArguments('build {{args}} --release', ['App']), 'build App --release');
  assert.equal(applyCommandArguments('build', []), 'build');
  assert.equal(applyCommandArguments('echo {{args}}', ['$&']), "echo '$&'");
});

test('drop needs --confirm, refuses uncommitted work, bundles own commits and cleans everything', () => {
  const mainRoot = createRecipeRepo();
  const created = createWorktree(mainRoot, 'dropped', { mode: 'light' });
  assert.throws(() => dropWorktree(mainRoot, 'dropped'), /--confirm/);
  commitInWorktree(created.path, 'feature.js', 'x\n');
  writeFileSync(join(created.path, 'src', 'app.js'), 'changed\n');
  assert.throws(() => dropWorktree(mainRoot, 'dropped', { confirm: true }), /uncommitted changes[\s\S]*src\/app\.js/);
  ensureWorkDirectoryIgnored(created.path);
  mkdirSync(join(created.path, '.ai1', 'work', 'dropped'), { recursive: true });
  writeFileSync(join(created.path, '.ai1', 'work', 'dropped', 'plan.md'), '---\nstatus: draft\n---\n');
  const dropResult = dropWorktree(mainRoot, 'dropped', { confirm: true, discardUncommitted: true });
  assert.deepEqual(dropResult.movedPlans, ['dropped']);
  assert.ok(existsSync(join(mainRoot, '.ai1', 'work', 'dropped', 'plan.md')), 'the plan of a session isolated in the worktree survives');
  assert.ok(existsSync(dropResult.bundlePath));
  assert.match(runGit(mainRoot, ['bundle', 'list-heads', dropResult.bundlePath]), /refs\/heads\/wt\/dropped/);
  assert.equal(existsSync(created.path), false);
  assert.equal(runGit(mainRoot, ['branch', '--list', 'wt/dropped']), '');
  assert.equal(readWorktreeState(join(mainRoot, '.git'), 'dropped'), null);
  assert.ok(existsSync(join(mainRoot, 'data', 'models', 'model.bin')), 'the shared target survives');
});

const commitInMain = (mainRoot, fileName, fileText) => commitInWorktree(mainRoot, fileName, fileText);

test('finish rebases onto a moved base, fast-forwards it and cleans everything', () => {
  const mainRoot = createRecipeRepo();
  const created = createWorktree(mainRoot, 'done', { mode: 'light' });
  commitInWorktree(created.path, 'feature.js', 'feature\n');
  commitInMain(mainRoot, 'other.js', 'other\n');
  const finishResult = finishWorktree(mainRoot, 'done');
  assert.match(finishResult.steps.join('\n'), /rebased onto main[\s\S]*main fast-forwarded/);
  assert.ok(existsSync(join(mainRoot, 'feature.js')));
  assert.equal(runGit(mainRoot, ['log', '--format=%s', '-1']).trim(), 'change feature.js');
  assert.equal(existsSync(created.path), false);
  assert.equal(runGit(mainRoot, ['branch', '--list', 'wt/done']), '');
  assert.equal(readWorktreeState(join(mainRoot, '.git'), 'done'), null);
  assert.ok(existsSync(join(mainRoot, 'data', 'models', 'model.bin')));
});

test('listUncommittedPaths keeps the status columns of the first line, so a modified tracked file keeps its full path', () => {
  const mainRoot = createRecipeRepo(TEST_RECIPE);
  writeFileSync(join(mainRoot, 'src', 'app.js'), 'changed\n');
  assert.deepEqual(listUncommittedPaths(mainRoot).map((statusLine) => statusLine.slice(3)), ['src/app.js']);
});

test('finish run from inside the worktree exits 0 and says to leave the removed folder before the next command', () => {
  const mainRoot = createRecipeRepo();
  const created = createWorktree(mainRoot, 'inside', { mode: 'light' });
  commitInWorktree(created.path, 'feature.js', 'feature\n');
  const cliResult = runWorktreeCli(created.path, ['finish', 'inside']);
  assert.equal(cliResult.exitCode, 0);
  assert.equal(existsSync(created.path), false);
  assert.match(cliResult.output, new RegExp(`This shell was inside the removed worktree: \\\`cd ${mainRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\\``));
});

test('finish refuses uncommitted work, stops on conflicts and on a dirty base checkout', () => {
  const mainRoot = createRecipeRepo({ ...TEST_RECIPE, finish: { dirty_base_paths_ok: ['notes/'] } });
  const created = createWorktree(mainRoot, 'busy', { mode: 'light' });
  writeFileSync(join(created.path, 'src', 'app.js'), 'wip\n');
  assert.throws(() => finishWorktree(mainRoot, 'busy'), /uncommitted changes/);
  runGit(created.path, ['add', '.']);
  runGit(created.path, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'branch edit']);
  commitInMain(mainRoot, 'src/app.js', 'main edit\n');
  assert.throws(() => finishWorktree(mainRoot, 'busy'), /could not rebase onto main \(conflicts\)/);
  assert.equal(runGit(created.path, ['status', '--porcelain']), '', 'the rebase was aborted');
  runGit(created.path, ['merge', '-q', '-X', 'ours', '-m', 'merge main', 'main']);
  writeFileSync(join(mainRoot, 'src', 'other.js'), 'uncommitted in main\n');
  assert.throws(() => finishWorktree(mainRoot, 'busy'), /uncommitted changes, so it cannot move[\s\S]*src\/other\.js/);
  runGit(mainRoot, ['clean', '-fq', 'src']);
  mkdirSync(join(mainRoot, 'notes'));
  writeFileSync(join(mainRoot, 'notes', 'draft.md'), 'another session\n');
  const finishResult = finishWorktree(mainRoot, 'busy');
  assert.match(finishResult.steps[0], /already contains the base/);
  assert.ok(existsSync(join(mainRoot, 'notes', 'draft.md')), 'allowed dirty paths stay as they were');
});

test('finish takes pre-finish from the branch when the branch changes it, and says so', () => {
  const mainRoot = createRecipeRepo({ ...TEST_RECIPE, commands: { 'pre-finish': ['npm test', 'python3 check.py'] } });
  const created = createWorktree(mainRoot, 'recipe', { mode: 'light' });
  const branchRecipePath = join(created.path, RECIPE_RELATIVE_PATH);
  writeFileSync(branchRecipePath, JSON.stringify({ ...TEST_RECIPE, commands: { 'pre-finish': ['npm test', 'node check.mjs'] } }));
  runGit(created.path, ['add', RECIPE_RELATIVE_PATH]);
  runGit(created.path, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'check in node']);
  const ranCommands = [];
  const finishResult = finishWorktree(mainRoot, 'recipe', { runCommand: (commandText) => { ranCommands.push(commandText); return 0; } });
  assert.deepEqual(ranCommands, ['npm test', 'node check.mjs']);
  assert.match(finishResult.steps.join('\n'), /pre-finish taken from the branch's recipe, which changes it: npm test && node check\.mjs\npre-finish passed/);
});

test('finish keeps the base pre-finish when the branch does not change it', () => {
  const mainRoot = createRecipeRepo({ ...TEST_RECIPE, commands: { 'pre-finish': 'npm test' } });
  const created = createWorktree(mainRoot, 'same', { mode: 'light' });
  commitInWorktree(created.path, 'fix.js', 'fix\n');
  const ranCommands = [];
  const finishResult = finishWorktree(mainRoot, 'same', { runCommand: (commandText) => { ranCommands.push(commandText); return 0; } });
  assert.deepEqual(ranCommands, ['npm test']);
  assert.doesNotMatch(finishResult.steps.join('\n'), /branch's recipe/);
});

test('finish runs pre-finish and moves a base that is not checked out anywhere', () => {
  const mainRoot = createRecipeRepo({ ...TEST_RECIPE, commands: { 'pre-finish': 'npm test' } });
  runGit(mainRoot, ['branch', 'release']);
  const created = createWorktree(mainRoot, 'rel', { mode: 'light', base: 'release' });
  commitInWorktree(created.path, 'fix.js', 'fix\n');
  assert.throws(() => finishWorktree(mainRoot, 'rel', { runCommand: () => 1 }), /pre-finish failed/);
  assert.ok(existsSync(created.path));
  const finishResult = finishWorktree(mainRoot, 'rel', { runCommand: () => 0 });
  assert.match(finishResult.steps.join('\n'), /pre-finish passed[\s\S]*release moved/);
  assert.equal(runGit(mainRoot, ['log', '--format=%s', '-1', 'release']).trim(), 'change fix.js');
  assert.equal(existsSync(join(mainRoot, 'fix.js')), false, 'main is untouched');
  assert.match(finishResult.steps.at(-1), /worktree and branch .* removed/);
  assert.equal(runGit(mainRoot, ['branch', '--list', finishResult.steps.at(-1).match(/branch (\S+) removed/)[1]]).trim(), '', 'the branch is really gone although main has another HEAD');
});

test('finish asks for the knowledge bundle when the branch changes code without touching it', () => {
  const mainRoot = createRecipeRepo();
  mkdirSync(join(mainRoot, '.ai1', 'okf'), { recursive: true });
  writeFileSync(join(mainRoot, '.ai1', 'okf', 'index.md'), '---\nokf_version: "0.2"\n---\n# Bundle\n');
  writeFileSync(join(mainRoot, '.ai1', 'config.json'), JSON.stringify({ features: { okf: true } }));
  runGit(mainRoot, ['add', '.']);
  runGit(mainRoot, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'okf']);
  const created = createWorktree(mainRoot, 'docs', { mode: 'light' });
  commitInWorktree(created.path, 'feature.js', 'feature\n');
  assert.throws(() => finishWorktree(mainRoot, 'docs'), /does not touch the knowledge bundle[\s\S]*feature\.js[\s\S]*--ack/);
  const finishResult = finishWorktree(mainRoot, 'docs', { acknowledgement: 'internal helper, no documented asset' });
  assert.deepEqual(finishResult.notes, ['knowledge bundle not updated: internal helper, no documented asset'], 'the validator ran in-process');
});

test('the ai1 worktree CLI creates, lists and drops, in text and JSON', () => {
  const mainRoot = createRecipeRepo();
  const ai1Cli = (cliArguments) => execFileSync(process.execPath, [new URL('../bin/ai1', import.meta.url).pathname, ...cliArguments], { cwd: mainRoot, encoding: 'utf8' });
  const createdText = ai1Cli(['worktree', 'create', 'cli-made', '--mode', 'light']);
  assert.match(createdText, /worktree cli-made ready at .*cli-made\nbranch wt\/cli-made from main \| mode light/);
  assert.match(createdText, /next: ai1 worktree run cli-made setup/);
  assert.match(createdText, /EnterWorktree with path/);
  assert.equal(JSON.parse(ai1Cli(['worktree', 'list', '--json']))[0].name, 'cli-made');
  assert.match(ai1Cli(['worktree', 'list']), /cli-made {2}wt\/cli-made <- main \| ahead 0 behind 0 \| clean \| mode light \| port \d+/);
  assert.match(ai1Cli(['worktree', 'drop', 'cli-made', '--confirm']), /worktree cli-made dropped/);
  assert.throws(() => ai1Cli(['worktree', 'drop', 'cli-made', '--confirm']), /no worktree "cli-made"/);
});

function hookOptions(mainRoot) {
  return {
    environment: { CLAUDE_PROJECT_DIR: mainRoot, CLAUDE_PLUGIN_DATA: mkdtempSync(join(tmpdir(), 'ai1-data-')) },
    homeDirectory: mkdtempSync(join(tmpdir(), 'ai1-home-')),
    reportInternalError: (errorMessage) => { throw new Error(errorMessage); },
  };
}

const contextOf = (hookOutput) => hookOutput?.hookSpecificOutput?.additionalContext ?? '';

test('worktree-brief: gives the rules with the basic recipe or a project recipe, says how to complete the project recipe, names the session worktree [session-start-diet:S3]', () => {
  const bareRoot = createTemporaryProject({ features: { okf: false, worktrees: true } });
  runGit(bareRoot, ['init', '-q']);
  const bareContext = contextOf(runHookEvent('SessionStart', { session_id: 's', cwd: bareRoot, source: 'startup' }, hookOptions(bareRoot)));
  assert.match(bareContext, /Worktrees: any change to the files of this repo happens in a worktree/, 'no recipe file needed');
  assert.match(bareContext, /add the fix to \.claude\/skills\/worktree\/recipe\.json yourself \(\/ai1:worktrees-plan-recipe\) and say it in one line; propose it first when it would share a folder that holds state or delete data/);
  assert.match(bareContext, /Start every progress report with one line naming the worktree you work in/);
  assert.match(bareContext, /Except knowledge of done work \(CLAUDE\.md, docs\/, the bundle\): to this session's open worktree if from its work, else straight to the trunk, committed at once\./);
  assert.match(bareContext, /Close it yourself, without asking, once the work is done and verified/);
  assert.doesNotMatch(bareContext, /no worktree recipe/);
  const mainRoot = createRecipeRepo();
  mkdirSync(join(mainRoot, '.ai1'), { recursive: true });
  writeFileSync(join(mainRoot, '.ai1', 'config.json'), JSON.stringify({ features: { okf: false, worktrees: true, sizing: true } }));
  const options = hookOptions(mainRoot);
  const mainContext = contextOf(runHookEvent('SessionStart', { session_id: 's', cwd: mainRoot, source: 'startup' }, options));
  assert.match(mainContext, /Worktrees: any change to the files of this repo happens in a worktree, never in the main checkout[\s\S]*create one before the first edit[\s\S]*ai1 worktree create <name>/);
  assert.match(mainContext, /plan and deep tasks are built in their own worktree/);
  assert.doesNotMatch(mainContext, /This session works in/);
  assert.equal(mainContext, contextOf(runHookEvent('SessionStart', { session_id: 's', cwd: mainRoot, source: 'startup' }, options)), 'byte-stable');
  const created = createWorktree(mainRoot, 'brief', { mode: 'light' });
  const worktreeContext = contextOf(runHookEvent('SessionStart', { session_id: 's2', cwd: created.path, source: 'startup' }, options));
  assert.match(worktreeContext, new RegExp(`This session works in worktree \`brief\` \\(${created.path}; branch \`wt/brief\`, mode light, port ${created.port}\\)`));
});

// A Node repo with no recipe file: package-lock.json, an ignored .env (and one in frontend/), verify `npm test`.
function createNodeRepoWithoutRecipe() {
  const mainRoot = realpathSync(mkdtempSync(join(tmpdir(), 'ai1-wt-basic-')));
  mkdirSync(join(mainRoot, '.ai1'));
  writeFileSync(join(mainRoot, '.ai1', 'config.json'), JSON.stringify({ version: 2, verify: ['npm test'] }));
  writeFileSync(join(mainRoot, '.gitignore'), '.env\nnode_modules/\n.claude/worktrees/\n');
  writeFileSync(join(mainRoot, 'package.json'), '{"scripts":{"test":"node --test"}}\n');
  writeFileSync(join(mainRoot, 'package-lock.json'), '{}\n');
  mkdirSync(join(mainRoot, 'frontend'));
  writeFileSync(join(mainRoot, 'frontend', 'app.js'), 'x\n');
  runGit(mainRoot, ['init', '-q', '-b', 'main']);
  runGit(mainRoot, ['add', '.']);
  runGit(mainRoot, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  writeFileSync(join(mainRoot, '.env'), 'API=1\n');
  writeFileSync(join(mainRoot, 'frontend', '.env'), 'VITE=1\n');
  mkdirSync(join(mainRoot, 'node_modules', 'left-pad'), { recursive: true });
  writeFileSync(join(mainRoot, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1;\n');
  return mainRoot;
}

test('basic recipe: with no recipe file, create works from the trunk, copies ignored .env files, regenerates node_modules with npm ci, and pre-finish runs verify [all-on-by-default:S4]', () => {
  const mainRoot = createNodeRepoWithoutRecipe();
  runGit(mainRoot, ['checkout', '-q', '-b', 'side']);
  const loadedRecipe = loadRecipe(mainRoot);
  assert.equal(loadedRecipe.status, 'basic');
  assert.deepEqual(loadedRecipe.recipe.heavy, [{ path: 'node_modules', strategy: 'regenerate', command: 'npm ci' }]);
  assert.deepEqual(loadedRecipe.recipe.commands, { 'pre-finish': ['npm test'] });
  const created = createWorktree(mainRoot, 'x', { mode: 'light' });
  assert.equal(created.base, 'main', 'the trunk, not the branch the main checkout is on');
  assert.equal(readFileSync(join(created.path, '.env'), 'utf8'), 'API=1\n');
  assert.equal(readFileSync(join(created.path, 'frontend', '.env'), 'utf8'), 'VITE=1\n');
  assert.ok(!existsSync(join(created.path, 'node_modules')));
  assert.deepEqual(created.setup_commands, ['npm ci']);
  const executedCommands = [];
  runWorktreeCommand(mainRoot, 'x', 'pre-finish', { runCommand: (commandText) => { executedCommands.push(commandText); return 0; } });
  assert.deepEqual(executedCommands, ['npm test']);

  mkdirSync(join(mainRoot, '.claude', 'skills', 'worktree'), { recursive: true });
  writeFileSync(join(mainRoot, RECIPE_RELATIVE_PATH), JSON.stringify({ port: { env_file: '.env', variables: ['PORT'] } }));
  const projectRecipe = loadRecipe(mainRoot);
  assert.equal(projectRecipe.status, 'project');
  assert.deepEqual(projectRecipe.recipe.port, { env_file: '.env', variables: ['PORT'] });
  assert.deepEqual(projectRecipe.recipe.setup, ['npm ci'], 'fields the project recipe does not set come from the basic recipe');
});

test('basic recipe falling short: create lists what it does not cover, a failed setup or pre-finish says to complete the project recipe, and the project recipe fixes it [all-on-by-default:S5]', () => {
  const mainRoot = createNodeRepoWithoutRecipe();
  writeFileSync(join(mainRoot, '.gitignore'), '.env\n.env.*\nnode_modules/\n.claude/worktrees/\nmodels/\n');
  runGit(mainRoot, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'ignore models']);
  mkdirSync(join(mainRoot, 'models'));
  writeFileSync(join(mainRoot, 'models', 'weights.bin'), '');
  truncateSync(join(mainRoot, 'models', 'weights.bin'), UNCOVERED_FOLDER_BYTES);
  writeFileSync(join(mainRoot, 'frontend', '.env.local'), 'SECRET=1\n');
  mkdirSync(join(mainRoot, '.claude', 'skills', 'worktree'), { recursive: true });
  writeFileSync(join(mainRoot, RECIPE_RELATIVE_PATH), JSON.stringify({ copy: ['.env'], setup: ['false'] }));
  const ai1Cli = (cliArguments) => spawnSync(process.execPath, [new URL('../bin/ai1', import.meta.url).pathname, ...cliArguments], { cwd: mainRoot, encoding: 'utf8' });
  assert.match(ai1Cli(['worktree', 'create', 'first', '--mode', 'light']).stdout, /first worktree in this repo/, 'the first worktree reviews the recipe instead');
  const createOutput = ai1Cli(['worktree', 'create', 'short', '--mode', 'light']).stdout;
  assert.doesNotMatch(createOutput, /first worktree in this repo/);
  assert.match(createOutput, /not covered by the recipe: frontend\/\.env\.local \(ignored env file, not copied\), models \(ignored folder of 50 MB or more, neither copied nor regenerated\)/);
  assert.match(createOutput, /add the fix to \.claude\/skills\/worktree\/recipe\.json yourself - only the fields that differ from the basic recipe/);
  const setupRun = ai1Cli(['worktree', 'run', 'short', 'setup']);
  assert.notEqual(setupRun.status, 0);
  assert.match(setupRun.stdout, /`false` failed[\s\S]*add the fix to \.claude\/skills\/worktree\/recipe\.json yourself/);

  writeFileSync(join(mainRoot, RECIPE_RELATIVE_PATH), JSON.stringify({ heavy: [{ path: 'node_modules', strategy: 'regenerate', command: 'npm ci' }, { path: 'models', strategy: 'share' }] }));
  const fixedOutput = ai1Cli(['worktree', 'create', 'fixed', '--mode', 'light']).stdout;
  assert.doesNotMatch(fixedOutput, /not covered/);
  assert.ok(existsSync(join(mainRoot, '.claude', 'worktrees', 'fixed', 'frontend', '.env.local')), 'the basic copy patterns are back once the project recipe leaves copy alone');
});

test('first worktree of a repo: create says how the recipe is made, which project fields repeat the basic recipe, and asks to report and fix it; only once', () => {
  const mainRoot = createNodeRepoWithoutRecipe();
  const ai1Cli = (cliArguments) => execFileSync(process.execPath, [new URL('../bin/ai1', import.meta.url).pathname, ...cliArguments], { cwd: mainRoot, encoding: 'utf8' });
  const firstOutput = ai1Cli(['worktree', 'create', 'one', '--mode', 'light']);
  assert.match(firstOutput, /first worktree in this repo - recipe: basic recipe, worked out from the repo \(no \.claude\/skills\/worktree\/recipe\.json\)/);
  assert.match(firstOutput, /copy \.env, \.env\.\*, \*\/\.env, \*\/\.env\.\* \| heavy node_modules regenerate \(npm ci\) \| setup npm ci \| pre-finish npm test \| port none \| finish rebase/);
  assert.match(firstOutput, /Tell the person in a few lines how worktrees are made here[\s\S]*Fix what falls short in \.claude\/skills\/worktree\/recipe\.json yourself/);
  assert.doesNotMatch(ai1Cli(['worktree', 'create', 'two', '--mode', 'light']), /first worktree in this repo/);
  ai1Cli(['worktree', 'drop', 'one', '--confirm']);
  ai1Cli(['worktree', 'drop', 'two', '--confirm']);
  assert.doesNotMatch(ai1Cli(['worktree', 'create', 'three', '--mode', 'light']), /first worktree in this repo/, 'once per repo, not each time none are left');

  const projectRoot = createNodeRepoWithoutRecipe();
  mkdirSync(join(projectRoot, '.claude', 'skills', 'worktree'), { recursive: true });
  writeFileSync(join(projectRoot, RECIPE_RELATIVE_PATH), JSON.stringify({ version: 1, base: 'trunk', setup: ['npm ci', 'npm run build'], finish: { strategy: 'rebase', allow_merge: false } }));
  const loadedRecipe = loadRecipe(projectRoot);
  assert.deepEqual(loadedRecipe.projectFields, ['base', 'setup', 'finish']);
  assert.deepEqual(loadedRecipe.redundantFields, ['base', 'finish.strategy']);
  const projectCreated = createWorktree(projectRoot, 'one', { mode: 'light' });
  assert.equal(projectCreated.recipe_review.status, 'project');
  assert.deepEqual(projectCreated.recipe_review.redundant_fields, ['base', 'finish.strategy']);
  assert.equal(createWorktree(projectRoot, 'two', { mode: 'light' }).recipe_review, null);
});

test('worktree-reminder: on change and every N prompts, marking this session, then once when none are left', () => {
  const mainRoot = createRecipeRepo({ ...TEST_RECIPE, reminder_every: 4 });
  mkdirSync(join(mainRoot, '.ai1'), { recursive: true });
  writeFileSync(join(mainRoot, '.ai1', 'config.json'), JSON.stringify({ features: { okf: false, worktrees: true } }));
  const options = hookOptions(mainRoot);
  const sendPrompt = (workingDirectory) => contextOf(runHookEvent('UserPromptSubmit', { session_id: 's', cwd: workingDirectory, prompt: 'go' }, options));
  assert.equal(sendPrompt(mainRoot), '', 'no worktrees, nothing to say');
  const created = createWorktree(mainRoot, 'remind', { mode: 'light' });
  assert.match(sendPrompt(created.path), /\[ai1 worktrees\] Active: remind \(wt\/remind, light, port \d+\) <- this session\. Start your reply/);
  assert.equal(sendPrompt(created.path), '', 'unchanged, not yet periodic');
  assert.match(sendPrompt(created.path), /Active: remind/, 'fourth prompt is periodic');
  createWorktree(mainRoot, 'other', { mode: 'light' });
  assert.match(sendPrompt(created.path), /other \(wt\/other[^;]*\); remind .*<- this session/);
  dropWorktree(mainRoot, 'remind', { confirm: true });
  dropWorktree(mainRoot, 'other', { confirm: true });
  assert.equal(sendPrompt(mainRoot), '[ai1 worktrees] No active worktrees now.');
  assert.equal(sendPrompt(mainRoot), '');
});

test('worktree-trunk-docs: a knowledge edit in the main checkout is stopped once while this session has a worktree; code, other sessions and the worktree itself pass', () => {
  const mainRoot = createRecipeRepo();
  mkdirSync(join(mainRoot, '.ai1'), { recursive: true });
  writeFileSync(join(mainRoot, '.ai1', 'config.json'), JSON.stringify({ features: { okf: false, worktrees: true } }));
  const options = hookOptions(mainRoot);
  const editFile = (sessionId, filePath, workingDirectory = mainRoot) => runHookEvent('PreToolUse', {
    session_id: sessionId, cwd: workingDirectory, tool_name: 'Edit', tool_input: { file_path: filePath, old_string: 'a', new_string: 'b' },
  }, options)?.hookSpecificOutput?.permissionDecision ?? 'allow';
  assert.equal(editFile('mine', join(mainRoot, 'CLAUDE.md')), 'allow', 'no worktree: knowledge goes to the trunk');
  const created = createWorktree(mainRoot, 'task', { mode: 'light', sessionId: 'mine' });
  assert.equal(readWorktreeState(join(mainRoot, '.git'), 'task').created_by_session, 'mine');
  const stopped = runHookEvent('PreToolUse', { session_id: 'mine', cwd: mainRoot, tool_name: 'Write', tool_input: { file_path: join(mainRoot, '.ai1', 'okf', 'x.md'), content: 'x' } }, options);
  assert.equal(stopped.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(stopped.hookSpecificOutput.permissionDecisionReason, /`\.ai1\/okf\/x\.md` is in the main checkout[\s\S]*worktree `task`[\s\S]*edit the file there[\s\S]*repeat the same edit/);
  assert.equal(editFile('mine', join(mainRoot, '.ai1', 'okf', 'x.md')), 'allow', 'repeated: the agent decided it describes the trunk');
  assert.equal(editFile('mine', join(mainRoot, 'docs', 'guide.md')), 'deny', 'each file once');
  assert.equal(editFile('mine', join(mainRoot, 'src', 'app.js')), 'allow', 'code is not this hook\'s business');
  assert.equal(editFile('mine', join(created.path, 'CLAUDE.md'), created.path), 'allow', 'in the worktree');
  assert.equal(editFile('other', join(mainRoot, 'README.md')), 'allow', 'another session\'s worktree does not count');
  assert.equal(editFile('entered', join(mainRoot, 'README.md'), created.path), 'deny', 'a session working in the worktree has it too');
});

test('ports are stable per name and skip taken ones; env files keep other lines', () => {
  assert.equal(pickWorktreePort('feature-a', [12000, 12999]), pickWorktreePort('feature-a', [12000, 12999]));
  const firstPort = pickWorktreePort('feature-a', [12000, 12999]);
  assert.notEqual(pickWorktreePort('feature-a', [12000, 12999], new Set([firstPort])), firstPort);
  assert.throws(() => pickWorktreePort('x', [12000, 12001], new Set([12000, 12001])), /no free port/);
  assert.ok(listListeningPorts() instanceof Set);
  const envPath = join(mkdtempSync(join(tmpdir(), 'ai1-env-')), '.env');
  writeFileSync(envPath, '# comment\nexport PORT=1\nOTHER=x\n');
  writeEnvVariables(envPath, { PORT: '12345', NEW_VAR: 'y' });
  assert.equal(readFileSync(envPath, 'utf8'), '# comment\nPORT=12345\nOTHER=x\nNEW_VAR=y\n');
});

test('base trunk: the main branch is detected whatever its name, checked, and a stale trunk is reported', () => {
  const trunkRecipe = { ...TEST_RECIPE, base: 'trunk' };
  const developRepo = createRecipeRepo(trunkRecipe);
  runGit(developRepo, ['branch', '-m', 'main', 'develop']);
  assert.equal(createWorktree(developRepo, 'no-config', { mode: 'light', diskSpace: PLENTY_OF_DISK }).base, 'develop', 'no .ai1/config.json: detected');
  mkdirSync(join(developRepo, '.ai1'), { recursive: true });
  writeFileSync(join(developRepo, '.ai1', 'config.json'), JSON.stringify({ version: 1 }));
  assert.equal(createWorktree(developRepo, 'no-trunk', { mode: 'light', diskSpace: PLENTY_OF_DISK }).base, 'develop', 'a config without trunk: detected, not "main"');

  writeFileSync(join(developRepo, '.ai1', 'config.json'), JSON.stringify({ version: 1, trunk: 'master' }));
  assert.throws(() => createWorktree(developRepo, 'missing-base', { mode: 'light', diskSpace: PLENTY_OF_DISK }), /the base master does not exist in this repo: set "trunk"/);

  runGit(developRepo, ['branch', 'master']);
  runGit(developRepo, ['update-ref', 'refs/remotes/origin/develop', 'develop']);
  runGit(developRepo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop']);
  const staleTrunk = createWorktree(developRepo, 'stale-trunk', { mode: 'light', diskSpace: PLENTY_OF_DISK });
  assert.equal(staleTrunk.base, 'master', 'the configured trunk wins');
  assert.ok(staleTrunk.warnings.some((warningText) => /base is master .* but origin\/HEAD points to develop/.test(warningText)));
});

// A repo whose recipe pre-finish runs `preFinish`, with okf and verify (`npm test`) on and a bundle.
function createCheckedRepo(preFinish) {
  const mainRoot = createRecipeRepo({ ...TEST_RECIPE, commands: { 'pre-finish': preFinish } });
  mkdirSync(join(mainRoot, '.ai1', 'okf'), { recursive: true });
  writeFileSync(join(mainRoot, '.ai1', 'okf', 'index.md'), '---\nokf_version: "0.2"\n---\n# Bundle\n');
  writeFileSync(join(mainRoot, '.ai1', 'config.json'), JSON.stringify({ features: { okf: true, verify: true }, verify: ['npm test'] }));
  runGit(mainRoot, ['add', '.']);
  runGit(mainRoot, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'okf']);
  return mainRoot;
}

function finishCodeAndConcept(mainRoot, worktreeName) {
  const created = createWorktree(mainRoot, worktreeName, { mode: 'light', diskSpace: PLENTY_OF_DISK });
  commitInWorktree(created.path, 'feature.js', 'feature\n');
  writeFileSync(join(created.path, '.ai1', 'okf', 'feature.md'), '---\ntype: Component\ntitle: Feature\ndescription: The feature.\n---\nIt does the feature.\n');
  runGit(created.path, ['add', '.']);
  runGit(created.path, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'concept']);
  finishWorktree(mainRoot, worktreeName, { runCommand: () => 0 });
}

test('finish records what it wrote into the base, so its Stop hooks do not ask again until a file is edited', () => {
  const mainRoot = createCheckedRepo(['npm test']);
  const options = { environment: { CLAUDE_PLUGIN_DATA: mkdtempSync(join(tmpdir(), 'ai1-data-')) }, homeDirectory: mkdtempSync(join(tmpdir(), 'ai1-home-')) };
  runHookEvent('SessionStart', { session_id: 's', cwd: mainRoot, source: 'startup' }, options);
  const baseHead = runGit(mainRoot, ['rev-parse', 'HEAD']).trim();
  finishCodeAndConcept(mainRoot, 'checked');
  const featureModified = statSync(join(mainRoot, 'feature.js')).mtimeMs;
  // The bundle keeps the dates the fast-forward gave it, after the session started (as in real use:
  // finish runs minutes into a session); until 2026-11-09 the test moved them a second back, so the
  // overview check passed only when the run took under a second.
  assert.ok(integratedFileMatcher(mainRoot, 'verified')('feature.js', featureModified));
  assert.ok(integratedFileMatcher(mainRoot, 'knowledge_checked')('feature.js', featureModified));
  assert.deepEqual(listSessionChangedCode(mainRoot, { baseHead, sessionStartMilliseconds: 0 }, ['.ai1/**']), []);
  assert.equal(runHookEvent('Stop', { session_id: 's', cwd: mainRoot }, options), null, 'okf-upkeep does not ask about the integrated files');
  writeFileSync(join(mainRoot, 'feature.js'), 'edited after the integration\n');
  const laterDate = new Date(Date.now() + 5000);
  utimesSync(join(mainRoot, 'feature.js'), laterDate, laterDate);
  assert.deepEqual(listSessionChangedCode(mainRoot, { baseHead, sessionStartMilliseconds: 0 }, ['.ai1/**']).map((changedFile) => changedFile.relativePath), ['feature.js']);
  assert.match(runHookEvent('Stop', { session_id: 's', cwd: mainRoot }, options).reason, /okf-upkeep[\s\S]*feature\.js/);
});

test('a concept edited after finish brought it in counts as this session\'s change again: the overview check asks', () => {
  const mainRoot = createCheckedRepo(['npm test']);
  const options = { environment: { CLAUDE_PLUGIN_DATA: mkdtempSync(join(tmpdir(), 'ai1-data-')) }, homeDirectory: mkdtempSync(join(tmpdir(), 'ai1-home-')) };
  runHookEvent('SessionStart', { session_id: 's', cwd: mainRoot, source: 'startup' }, options);
  finishCodeAndConcept(mainRoot, 'checked');
  assert.equal(runHookEvent('Stop', { session_id: 's', cwd: mainRoot }, options), null);
  const conceptPath = join(mainRoot, '.ai1', 'okf', 'feature.md');
  writeFileSync(conceptPath, `${readFileSync(conceptPath, 'utf8')}\nEdited after the integration.\n`);
  const laterDate = new Date(Date.now() + 5000);
  utimesSync(conceptPath, laterDate, laterDate);
  assert.match(runHookEvent('Stop', { session_id: 's', cwd: mainRoot }, options)?.reason ?? '', /changed concepts of the bundle[\s\S]*feature\.md/);
});

test('finish does not vouch for the verify commands when pre-finish does not run them', () => {
  const mainRoot = createCheckedRepo(['npm run lint']);
  finishCodeAndConcept(mainRoot, 'lint-only');
  const featureModified = statSync(join(mainRoot, 'feature.js')).mtimeMs;
  assert.equal(integratedFileMatcher(mainRoot, 'verified')('feature.js', featureModified), false);
  assert.ok(integratedFileMatcher(mainRoot, 'knowledge_checked')('feature.js', featureModified));
});
