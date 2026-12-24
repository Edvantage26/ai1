// The project context of the bundle (src/okf/okf-project.mjs): product, operations, open questions and
// the gap map, the session-start brief, and how a bundle from before the requirements machinery was
// removed (plan requirements-trim, 2026-12-05) keeps working.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHookEvent } from '../src/core/dispatcher.mjs';
import { setupRepo } from '../src/cli/setup-repo.mjs';
import { closePlan } from '../src/cli/verify-run.mjs';
import { createTemporaryProject } from './helpers.mjs';
import {
  buildGapMap, initProjectContext, addQuestion, addRequest, settleQuestion, listQuestions, isProjectContextEnabled,
} from '../src/okf/okf-project.mjs';
import { MAINTENANCE_TASKS, shouldShowMaintenanceTask } from '../src/maintenance/maintenance-tasks.mjs';
import { runMaintenanceReminder } from '../src/maintenance/maintenance-reminder.mjs';
import { writePersonProfile } from '../src/core/person-project.mjs';
import { validateOkfBundle } from '../src/okf/okf-validate.mjs';

const AI1_CLI = fileURLToPath(new URL('../bin/ai1', import.meta.url));
const INTERVIEW_SKILL_PATH = fileURLToPath(new URL('../skills/okf-interview-project/SKILL.md', import.meta.url));
const FIXED_NOW = new Date('2026-11-21T10:00:00Z');

function createBundle(extraConfig = {}) {
  const projectRoot = createTemporaryProject({ features: { okf: true }, ...extraConfig });
  const bundleDirectory = join(projectRoot, '.ai1', 'okf');
  mkdirSync(bundleDirectory, { recursive: true });
  writeFileSync(join(bundleDirectory, 'index.md'), '---\nokf_version: "0.2"\n---\n\n# Bundle\n');
  return { projectRoot, bundleDirectory };
}

function hookOptions() {
  return {
    environment: { CLAUDE_PLUGIN_DATA: mkdtempSync(join(tmpdir(), 'ai1-data-')) },
    homeDirectory: mkdtempSync(join(tmpdir(), 'ai1-home-')),
    reportInternalError: (errorMessage) => { throw new Error(errorMessage); },
  };
}

const readSessionStart = (projectRoot, source = 'startup') => runHookEvent('SessionStart', { session_id: 'session-1', cwd: projectRoot, source }, hookOptions()).hookSpecificOutput?.additionalContext || '';

function fillProductSection(bundleDirectory, heading, sectionText) {
  const productPath = join(bundleDirectory, 'product.md');
  const productText = readFileSync(productPath, 'utf8');
  writeFileSync(productPath, productText.replace(`## ${heading}\n`, `## ${heading}\n\n${sectionText}\n`));
}

// A bundle as the requirements machinery left it: requirement files, the questions in
// `requirements/`, its generated index, a concept that `satisfies` one, and the root link.
function createLegacyBundle() {
  const { projectRoot, bundleDirectory } = createBundle();
  writeFileSync(join(bundleDirectory, 'index.md'), '---\nokf_version: "0.2"\n---\n\n# Bundle\n\n* [Product](product.md) - the product.\n* [requirements/](requirements/index.md) - requirements by state, and the open questions.\n* [Payments](payments.md) - card checkout.\n');
  writeFileSync(join(bundleDirectory, 'product.md'), '---\ntype: Product\ntitle: Shop - product\nproject_context: true\n---\n\n## Purpose\n\nSell shoes online.\n');
  const requirementsDirectory = join(bundleDirectory, 'requirements');
  mkdirSync(requirementsDirectory, { recursive: true });
  const requirementFiles = {
    'R001-pay-by-card.md': '---\ntype: Requirement\ntitle: "R001 Pay by card"\nid: R001\nstate: active\npriority: must\ncheck_command: "npm test -- payments"\n---\n\nA customer pays by card.\n\n# History\n\n- 2026-11-21 active\n',
    'R002-native-mobile-app.md': '---\ntype: Requirement\ntitle: "R002 Native mobile app"\nid: R002\nstate: out-of-scope\npriority: must\n---\n\nA native mobile app.\n\n# History\n\n- 2026-11-21 out-of-scope (web first)\n',
    'R003-gift-cards-by-email.md': '---\ntype: Requirement\ntitle: "R003 Gift cards by email"\nid: R003\nstate: superseded\npriority: must\nsuperseded_by: R004\n---\n\nGift cards by email.\n\n# History\n\n- 2026-11-21 superseded\n',
    'questions.md': '---\ntype: OpenQuestions\ntitle: Open questions\n---\n\n## Q01: Where is it deployed?\n\n- status: open\n- about: deploy\n- asked: 2026-11-21\n',
    'index.md': '---\ntype: Index\ntitle: Requirements\n---\n\n* [R001](R001-pay-by-card.md)\n* [R002](R002-native-mobile-app.md)\n* [R003](R003-gift-cards-by-email.md)\n* [Questions](questions.md)\n',
  };
  for (const [fileName, fileText] of Object.entries(requirementFiles)) writeFileSync(join(requirementsDirectory, fileName), fileText);
  writeFileSync(join(bundleDirectory, 'payments.md'), '---\ntype: Component\ntitle: Payments\nresource: src/pay.js\nsatisfies: [R001]\n---\nCard checkout.\n');
  mkdirSync(join(projectRoot, 'src'), { recursive: true });
  writeFileSync(join(projectRoot, 'src', 'pay.js'), 'export const pay = 1;\n');
  return { projectRoot, bundleDirectory, requirementsDirectory, requirementFiles };
}

test('gap map: a bundle without project context is not started and every category is missing', () => {
  const { bundleDirectory } = createBundle();
  const gapMap = buildGapMap(bundleDirectory);
  assert.equal(gapMap.started, false);
  assert.ok(gapMap.categories.filter((projectCategory) => projectCategory.id !== 'stack-pieces').every((projectCategory) => projectCategory.status === 'missing'));
  assert.equal(gapMap.categories.find((projectCategory) => projectCategory.id === 'stack-pieces').status, 'clear', 'no stack to choose from: nothing missing');
});

test('gap map: clear, partial and missing from the Product sections, verify commands and open questions; scope only from its section', () => {
  const { bundleDirectory } = createBundle();
  initProjectContext(bundleDirectory, { projectTitle: 'Shop', now: FIXED_NOW });
  fillProductSection(bundleDirectory, 'Purpose', 'Sell shoes online.');
  fillProductSection(bundleDirectory, 'Deploy', 'TBD');
  fillProductSection(bundleDirectory, 'Users', 'Shop owners.');
  addQuestion(bundleDirectory, { text: 'Who are the second kind of users?', about: 'users', now: FIXED_NOW });
  const statusById = () => Object.fromEntries(buildGapMap(bundleDirectory, { verifyCommands: ['npm test'] }).categories.map((projectCategory) => [projectCategory.id, projectCategory.status]));
  assert.equal(buildGapMap(bundleDirectory).started, true);
  assert.equal(statusById().purpose, 'clear');
  assert.equal(statusById().deploy, 'partial');
  assert.equal(statusById().users, 'partial');
  assert.equal(statusById().scope, 'missing');
  assert.equal(statusById()['run-test'], 'clear');
  assert.equal(statusById().stack, 'missing');
  fillProductSection(bundleDirectory, 'Scope', 'In: the web shop. Out: a native mobile app (web first).');
  assert.equal(statusById().scope, 'clear');
});

test('technical vision: clear with its Product section or a decision tagged technical-vision not replaced; other decisions do not count', () => {
  const { bundleDirectory } = createBundle();
  initProjectContext(bundleDirectory, { projectTitle: 'Shop', now: FIXED_NOW });
  const visionStatus = () => buildGapMap(bundleDirectory).categories.find((projectCategory) => projectCategory.id === 'technical-vision').status;
  mkdirSync(join(bundleDirectory, 'decisions'), { recursive: true });
  writeFileSync(join(bundleDirectory, 'decisions', 'read-only-erp.md'), '---\ntype: Decision\ntitle: The ERP is read only\ntags: [decision]\n---\nRead only.\n');
  assert.equal(visionStatus(), 'missing', 'an unrelated decision is not the technical vision');
  writeFileSync(join(bundleDirectory, 'decisions', 'payments.md'), '---\ntype: Decision\ntitle: Payments with a hosted checkout\ntags: [decision, technical-vision, replaced]\ndecision_state: replaced\n---\nHosted checkout.\n');
  assert.equal(visionStatus(), 'missing', 'a replaced vision decision alone does not count');
  writeFileSync(join(bundleDirectory, 'decisions', 'payments-v2.md'), '---\ntype: Decision\ntitle: Payments with an embedded form\ntags: [decision, technical-vision, accepted]\ndecision_state: accepted\n---\nEmbedded.\n');
  assert.equal(visionStatus(), 'clear');
});

test('gap map: operations is missing until the Operations concept has text, partial naming the empty topics, clear when all are written; its Deploy answers deploy [project-operations:S1] [project-operations:S2]', () => {
  const { bundleDirectory } = createBundle();
  initProjectContext(bundleDirectory, { projectTitle: 'Shop', now: FIXED_NOW });
  const categoryById = () => Object.fromEntries(buildGapMap(bundleDirectory).categories.map((projectCategory) => [projectCategory.id, projectCategory]));
  assert.equal(categoryById().operations.status, 'missing');
  assert.equal(categoryById().deploy.status, 'missing');
  const operationsPath = join(bundleDirectory, 'operations.md');
  const fillOperationsSection = (heading, sectionText) => writeFileSync(operationsPath, readFileSync(operationsPath, 'utf8').replace(`## ${heading}\n`, `## ${heading}\n\n${sectionText}\n`));
  fillOperationsSection('Deploy', 'Push to main; the platform builds and deploys.');
  fillOperationsSection('Logs', 'TODO');
  assert.deepEqual([categoryById().operations.status, categoryById().operations.why], ['partial', 'empty: Environments, Database, Access, Monitoring, Alerts; placeholder: Logs']);
  assert.equal(categoryById().deploy.status, 'clear');
  for (const heading of ['Environments', 'Database', 'Access', 'Monitoring', 'Alerts']) fillOperationsSection(heading, 'none');
  fillOperationsSection('Logs', '`app logs --follow`');
  writeFileSync(operationsPath, readFileSync(operationsPath, 'utf8').replace('TODO', ''));
  assert.equal(categoryById().operations.status, 'clear');
  addQuestion(bundleDirectory, { text: 'Where do alerts go?', about: 'operations', now: FIXED_NOW });
  assert.deepEqual([categoryById().operations.status, categoryById().operations.why], ['partial', 'Q01 pending']);
  assert.deepEqual(validateOkfBundle(bundleDirectory).errors ?? [], []);
});

test('operations stay generic: the interview skill asks for them with no tool, host or vendor of anyone in particular; what the project lacks becomes an open question about operations [project-operations:S4] [project-operations:S5]', () => {
  const skillText = readFileSync(INTERVIEW_SKILL_PATH, 'utf8');
  const projectSourceText = readFileSync(fileURLToPath(new URL('../src/okf/okf-project.mjs', import.meta.url)), 'utf8');
  assert.match(skillText, /`operations\.md` \(`type: Operations`\)/);
  assert.match(skillText, /open question `--about operations`/);
  for (const checkedText of [skillText, projectSourceText]) {
    assert.doesNotMatch(checkedText, /dokploy|openobserve|uptime kuma|telegram|1password|grafana|datadog|sentry/i);
  }
});

test('init writes Product, Operations and questions at the bundle root, links them, creates no requirements folder; run again it writes nothing; the bundle stays conformant [requirements-trim:S2] [project-operations:S2]', () => {
  const { bundleDirectory } = createBundle();
  const writtenPaths = initProjectContext(bundleDirectory, { projectTitle: 'Shop', now: FIXED_NOW });
  assert.deepEqual(writtenPaths.sort(), ['index.md', 'operations.md', 'product.md', 'questions-and-requests.md']);
  const rootIndexText = readFileSync(join(bundleDirectory, 'index.md'), 'utf8');
  assert.match(rootIndexText, /\]\(product\.md\)/);
  assert.match(rootIndexText, /\[Operations\]\(operations\.md\)/);
  assert.match(rootIndexText, /\[Questions and requests\]\(questions-and-requests\.md\)/);
  assert.doesNotMatch(rootIndexText, /requirements/);
  assert.throws(() => readFileSync(join(bundleDirectory, 'requirements', 'index.md')), /ENOENT/);
  const productText = readFileSync(join(bundleDirectory, 'product.md'), 'utf8');
  assert.match(productText, /^## Scope$/m);
  assert.match(productText, /^## Technical vision$/m);
  const operationsText = readFileSync(join(bundleDirectory, 'operations.md'), 'utf8');
  assert.deepEqual([...operationsText.matchAll(/^## (.+)$/gm)].map((headingMatch) => headingMatch[1]), ['Deploy', 'Environments', 'Logs', 'Database', 'Access', 'Monitoring', 'Alerts']);
  assert.match(operationsText, /never its value/);
  assert.deepEqual(initProjectContext(bundleDirectory, { projectTitle: 'Shop', now: FIXED_NOW }), []);
  addQuestion(bundleDirectory, { text: 'Where is it deployed?', about: 'deploy', now: FIXED_NOW });
  const validationReport = validateOkfBundle(bundleDirectory);
  assert.deepEqual(validationReport.errors, []);
  assert.deepEqual(validationReport.warnings, []);
});

test('an existing Product concept elsewhere is reused, not duplicated', () => {
  const { bundleDirectory } = createBundle();
  mkdirSync(join(bundleDirectory, 'design'), { recursive: true });
  writeFileSync(join(bundleDirectory, 'design', 'product.md'), '---\ntype: Product\ntitle: Shop\n---\n\n## Users\n\n### Owner\nRuns a shop.\n');
  const writtenPaths = initProjectContext(bundleDirectory, { projectTitle: 'Shop', now: FIXED_NOW });
  assert.ok(!writtenPaths.includes('product.md'));
  const gapMap = buildGapMap(bundleDirectory);
  assert.equal(gapMap.product, 'design/product.md');
  assert.equal(gapMap.categories.find((projectCategory) => projectCategory.id === 'users').status, 'clear');
});

test('a Product concept of the design feature alone does not start the project; init marks it as project context', () => {
  const { projectRoot, bundleDirectory } = createBundle();
  writeFileSync(join(bundleDirectory, 'product.md'), '---\ntype: Product\ntitle: Shop\n---\n\n## Users\n\n### Owner\nRuns a shop.\n');
  assert.equal(buildGapMap(bundleDirectory).started, false);
  assert.doesNotMatch(readSessionStart(projectRoot), /Project context \(/);
  initProjectContext(bundleDirectory, { projectTitle: 'Shop', now: FIXED_NOW });
  assert.match(readFileSync(join(bundleDirectory, 'product.md'), 'utf8'), /^project_context: true$/m);
  assert.equal(buildGapMap(bundleDirectory).started, true);
  assert.match(readSessionStart(projectRoot), /Project context \(/);
});

test('questions: open, assumed and answered, each with its date and where the answer went', () => {
  const { bundleDirectory } = createBundle();
  addQuestion(bundleDirectory, { text: 'Where is it deployed?', about: 'deploy', now: FIXED_NOW });
  addQuestion(bundleDirectory, { text: 'Who approves releases?', about: 'decision-makers', now: FIXED_NOW });
  settleQuestion(bundleDirectory, 'Q01', { status: 'assumed', text: 'containers on a VPS, like the other projects', now: FIXED_NOW });
  settleQuestion(bundleDirectory, 'q02', { status: 'answered', text: 'the client', where: 'product.md', now: FIXED_NOW });
  const questions = listQuestions(bundleDirectory);
  assert.deepEqual(questions.map((question) => [question.id, question.status, question.about]), [['Q01', 'assumed', 'deploy'], ['Q02', 'answered', 'decision-makers']]);
  assert.equal(questions[0].assumption, 'containers on a VPS, like the other projects (2026-11-21)');
  assert.equal(questions[1].answer, 'the client (2026-11-21, in product.md)');
  assert.ok(readFileSync(join(bundleDirectory, 'questions-and-requests.md'), 'utf8').includes('## Q02: Who approves releases?'));
  assert.throws(() => addQuestion(bundleDirectory, { text: 'x?', about: 'nonsense' }), /--about/);
});

test('ai1 okf project from the command line: init, question add/assume/list and gaps; the removed subcommands get the usage error', () => {
  const { projectRoot, bundleDirectory } = createBundle();
  const runCli = (...cliArguments) => execFileSync(process.execPath, [AI1_CLI, 'okf', 'project', ...cliArguments], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  assert.match(runCli('init', '--title', 'Shop'), /wrote product\.md/);
  assert.equal(runCli('question', 'add', '--about', 'deploy', 'Where is it deployed?'), 'Q01: open');
  assert.equal(runCli('question', 'assume', 'Q01', 'containers', 'like', 'the', 'rest'), 'Q01: assumed');
  assert.equal(runCli('question', 'list'), 'Q01 [assumed, deploy] Where is it deployed? (assumed: containers like the rest (2026-11-21))'.replace('2026-11-21', new Date().toISOString().slice(0, 10)));
  const gapsText = runCli('gaps');
  assert.match(gapsText, /✗ deploy: missing \(Q01 pending\)/);
  assert.match(gapsText, /Open questions: 0 open, 1 assumed; open requests: 0/);
  assert.doesNotMatch(gapsText, /Requirements:/);
  assert.equal(JSON.parse(runCli('gaps', '--json')).started, true);
  assert.ok(readFileSync(join(bundleDirectory, 'questions-and-requests.md'), 'utf8').includes('- assumption: containers like the rest'));
  for (const removedArguments of [['req', 'list'], ['verify'], ['review'], ['conflicts', 'x'], ['decision', 'list']]) {
    assert.throws(() => runCli(...removedArguments), (cliFailure) => cliFailure.status === 2 && /usage: ai1 okf project init/.test(cliFailure.stderr));
  }
});

test('questions by who to ask: about a concept of the bundle, ask a contact, list what is pending for them, answering an assumed one reminds the assumption; the first question creates and links the file without the interview', () => {
  const { projectRoot, bundleDirectory } = createBundle();
  writeFileSync(join(bundleDirectory, 'payments.md'), '---\ntype: Component\ntitle: Payments\n---\n\nCard checkout.\n');
  const runCli = (...cliArguments) => execFileSync(process.execPath, [AI1_CLI, 'okf', 'project', ...cliArguments], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  assert.equal(runCli('question', 'add', '--about', 'payments.md', '--ask', 'Laura', 'Refund on cancel?'), 'Q01: open, to ask Laura');
  assert.match(readFileSync(join(bundleDirectory, 'index.md'), 'utf8'), /\[Questions and requests\]\(questions-and-requests\.md\) - doubts and requests still open, by who has to answer or do them/, 'linked from the root index with no project context');
  assert.equal(runCli('question', 'add', '--ask', 'the team', 'Which queue?'), 'Q02: open, to ask the team');
  assert.equal(runCli('question', 'add', '--about', 'users', '--ask', 'laura', 'Who else buys?'), 'Q03: open, to ask laura');
  runCli('question', 'assume', 'Q01', 'no refund');
  runCli('question', 'answer', 'Q03', 'shops', '--to', 'product.md');
  assert.equal(runCli('question', 'list', '--ask', 'LAURA'), `Q01 [assumed, ask Laura, payments.md] Refund on cancel? (assumed: no refund (${new Date().toISOString().slice(0, 10)}))`, 'pending only, name case-insensitive');
  assert.equal(runCli('question', 'list', '--ask', 'Pedro'), 'nothing pending with Pedro');
  assert.match(runCli('question', 'answer', 'Q01', 'refund', 'within', '14', 'days', '--to', 'payments.md'), /^Q01: answered\nthe work went on assuming: no refund \(\d{4}-\d{2}-\d{2}\)\. If the answer differs, review what was built on it\.$/);
  assert.equal(runCli('question', 'answer', 'Q02', 'none'), 'Q02: answered', 'no reminder without an assumption');
  assert.match(readFileSync(join(bundleDirectory, 'questions-and-requests.md'), 'utf8'), /# Closed\n\n## Q01: Refund on cancel\?\n\n- status: answered\n- about: payments\.md\n- ask: Laura\n/);
  assert.throws(() => addQuestion(bundleDirectory, { text: 'x?', about: 'missing.md' }), /--about/);
  assert.throws(() => addQuestion(bundleDirectory, { text: 'x?', about: '../outside.md' }), /--about/);
});

test('requests live with the questions: always for someone, what they block, done or canceled with a note; list shows both kinds; ai1 okf question|request without project; a question id is not a request', () => {
  const { projectRoot, bundleDirectory } = createBundle();
  writeFileSync(join(bundleDirectory, 'payments.md'), '---\ntype: Component\ntitle: Payments\n---\n\nCard checkout.\n');
  const runOkf = (...cliArguments) => execFileSync(process.execPath, [AI1_CLI, 'okf', ...cliArguments], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  assert.equal(runOkf('question', 'add', '--ask', 'Laura', 'Refund on cancel?'), 'Q01: open, to ask Laura');
  assert.equal(runOkf('request', 'add', '--ask', 'Laura', '--about', 'payments.md', '--blocks', 'card checkout', 'Access to the Stripe dashboard'), 'R01: open, asked of Laura, blocks card checkout');
  assert.equal(runOkf('project', 'request', 'add', '--ask', 'Laura', 'The logo as SVG'), 'R02: open, asked of Laura', 'also under ai1 okf project');
  assert.throws(() => runOkf('request', 'add', 'Nobody to do it'), (cliFailure) => cliFailure.status === 1 && /a request needs who has to do it/.test(cliFailure.stderr));
  assert.throws(() => runOkf('request', 'done', 'Q01', 'x'), (cliFailure) => /Q01 is a question, not a request/.test(cliFailure.stderr));
  assert.equal(runOkf('question', 'list', '--ask', 'laura'), ['Q01 [open, ask Laura] Refund on cancel?', 'R01 [open, ask Laura, payments.md, blocks card checkout] Access to the Stripe dashboard', 'R02 [open, ask Laura] The logo as SVG'].join('\n'));
  assert.equal(runOkf('request', 'done', 'R01', 'access given', '--to', 'payments.md'), 'R01: done');
  assert.equal(runOkf('request', 'cancel', 'R02', 'they use the PNG'), 'R02: canceled');
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(runOkf('request', 'list', '--ask', 'Laura'), 'Q01 [open, ask Laura] Refund on cancel?', 'closed requests are not pending');
  assert.match(runOkf('request', 'list'), new RegExp(`R01 \\[done, ask Laura, payments\\.md, blocks card checkout\\] Access to the Stripe dashboard \\(done: access given \\(${today}, in payments\\.md\\)\\)\\nR02 \\[canceled, ask Laura\\] The logo as SVG \\(canceled: they use the PNG \\(${today}\\)\\)`));
  const fileText = readFileSync(join(bundleDirectory, 'questions-and-requests.md'), 'utf8');
  assert.match(fileText, /^type: QuestionsAndRequests$/m);
  assert.match(fileText, /## Q01: Refund on cancel\?[\s\S]*# Closed\n\n## R01: Access to the Stripe dashboard\n\n- status: done\n- about: payments\.md\n- ask: Laura\n- blocks: card checkout\n/);
  assert.deepEqual(listQuestions(bundleDirectory).map((question) => question.id), ['Q01'], 'requests are not questions');
});

test('okf-project at session start counts questions and requests per person and puts the blocking requests first', () => {
  const { projectRoot, bundleDirectory } = createBundle();
  addQuestion(bundleDirectory, { text: 'Refund on cancel?', ask: 'Laura', now: FIXED_NOW });
  addRequest(bundleDirectory, { text: 'The logo as SVG', ask: 'Laura', now: FIXED_NOW });
  addRequest(bundleDirectory, { text: 'Access to the Stripe dashboard', ask: 'Laura', blocks: 'card checkout', now: FIXED_NOW });
  const sessionStartText = readSessionStart(projectRoot);
  assert.match(sessionStartText, /Pending by who has to answer or do it: Laura 1 question, 2 requests \(1 blocking\)/);
  assert.match(sessionStartText, /- R02 \[Laura\] Access to the Stripe dashboard \(blocks card checkout\)\n- Q01 \[Laura\] Refund on cancel\?\n- \.\.\. and 1 more/);
});

test('okf-project at session start before the project context starts: only the open questions, counted per person to ask', () => {
  const { projectRoot, bundleDirectory } = createBundle();
  addQuestion(bundleDirectory, { text: 'Refund on cancel?', ask: 'Laura', now: FIXED_NOW });
  addQuestion(bundleDirectory, { text: 'Which colour?', ask: 'Laura', now: FIXED_NOW });
  addQuestion(bundleDirectory, { text: 'Which queue?', now: FIXED_NOW });
  const sessionStartText = readSessionStart(projectRoot);
  assert.doesNotMatch(sessionStartText, /Project doubts|Project context \(/);
  assert.match(sessionStartText, /Pending by who has to answer or do it: Laura 2 questions; the person 1 question \(`ai1 okf question list --ask <who>`; when the person is about to write to them, offer to gather them in one message\)\./);
  assert.match(sessionStartText, /- Q01 \[Laura\] Refund on cancel\?\n- Q02 \[Laura\] Which colour\?\n- \.\.\. and 1 more/);
});

test('/ai1:okf-interview-project infers and shows a draft first, asks one question at a time with a recommended answer, at most 5, and writes into the bundle concepts, with no requirement commands', () => {
  const skillText = readFileSync(INTERVIEW_SKILL_PATH, 'utf8');
  assert.match(skillText, /^allowed-tools: Bash\("\$\{CLAUDE_PLUGIN_DATA\}\/bin\/ai1" skill-context \*\) Bash\("\$\{CLAUDE_PLUGIN_DATA\}\/bin\/ai1" okf project \*\) Bash\("\$\{CLAUDE_PLUGIN_DATA\}\/bin\/ai1" okf stack \*\)$/m);
  assert.match(skillText, /"inicializa el proyecto"/);
  assert.match(skillText, /## 2\. Infer before asking[\s\S]*as a \*\*draft\*\*, then show the person/);
  assert.match(skillText, /Kickoff starts open: "¿Qué es este proyecto y para quién\?"/);
  assert.match(skillText, /At most 5 questions per sitting/);
  assert.match(skillText, /Every question carries your recommended answer/);
  assert.match(skillText, /ai1 okf project question add --about <category>/);
  assert.match(skillText, /`## Scope`/);
  assert.doesNotMatch(skillText, /req add|req set|okf project decision|okf project verify|okf project review|conflicts|R<nnn>|satisfies/);
});

test('/ai1:okf-interview-project chooses a new project\'s stack from its drivers: whole stacks weighed, one recommended, kept as a technical-vision decision with when to revisit it; generic, no vendor', () => {
  const skillText = readFileSync(INTERVIEW_SKILL_PATH, 'utf8');
  const selectionText = readFileSync(fileURLToPath(new URL('../skills/okf-interview-project/stack-selection.md', import.meta.url)), 'utf8');
  const frontmatterText = skillText.slice(0, skillText.indexOf('\n---', 4)).replace(/\s+/g, ' ');
  assert.match(frontmatterText, /"qué stack uso para este proyecto", "elige el stack ideal"/);
  for (const driverName of ['Kind of application', 'Load at launch', 'Expected growth', 'Data', 'Who builds and keeps it', 'Budget and time', 'Imposed']) {
    assert.ok(selectionText.includes(`| ${driverName} |`), `driver ${driverName}`);
  }
  assert.match(selectionText, /at most 3 of\s+them/);
  assert.match(selectionText, /`ai1 okf stack catalog`[\s\S]*Known technology is the default[\s\S]*The simplest stack that meets the drivers is always one of the candidates/);
  assert.match(selectionText, /## 3\. Research only the open parts[\s\S]*one subagent[\s\S]*link and date each/);
  assert.match(selectionText, /## 4\. Two or three whole stacks[\s\S]*not pieces chosen one by one[\s\S]*where it breaks first[\s\S]*Recommend one[\s\S]*The person chooses/);
  assert.match(selectionText, /`decisions\/stack-choice\.md` \(`type: Decision`, tag\s+`technical-vision`[\s\S]*`# Revisit when` section: the measurable\s+thresholds/);
  assert.match(skillText, /or a project already built has no stack decision, follow\s+\[stack-selection\.md\]/);
  assert.match(skillText, /no stack decision \(`decisions\/stack-choice\.md`\) in a project with code: a question for the\s+person to review the stack/);
  assert.match(selectionText, /## 0\. A project already built[\s\S]*the current\s+stack is always one of the candidates[\s\S]*piece by piece/);
  assert.doesNotMatch(selectionText, /dokploy|openobserve|uptime kuma|telegram|1password|vercel|aws|supabase|firebase|~\/[A-Za-z]/i);
});

test('/ai1:okf-interview-project fits a project already built or documented, and its review mode records the doubts by who to ask without asking', () => {
  const skillText = readFileSync(INTERVIEW_SKILL_PATH, 'utf8');
  assert.match(skillText, /"repasa la documentación y saca las dudas"/);
  assert.match(skillText, /on a new project\s+and on one already built or documented/);
  const reviewStep = skillText.slice(skillText.indexOf('## Review mode'), skillText.indexOf('## 3. Ask'));
  assert.match(reviewStep, /Read every concept of the bundle/);
  assert.match(reviewStep, /a contradiction: two concepts, a concept and a client document, or a document and the code/);
  assert.match(reviewStep, /`ai1 okf project question list` \(questions and requests\) and skip what is already there/);
  assert.match(reviewStep, /those are requests, not questions[\s\S]*ai1 okf project request add --ask "<who>"/);
  assert.match(reviewStep, /question add --about <concept\.md or category> --ask "<who>"/);
  assert.match(reviewStep, /count of questions and requests per person[\s\S]*\/ai1:messages-draft-message/);
  assert.match(skillText, /Review mode asks\s+none: it only records them/);
  assert.match(skillText, /Questions for a client are recorded only in a repo that is not public/);
});

test('/ai1:okf-interview-project reads the project documents outside the repo before asking: from its customization, links and related repos; cites them; asks once for more and offers to save a new folder (issue #11)', () => {
  const skillText = readFileSync(INTERVIEW_SKILL_PATH, 'utf8');
  const inferStep = skillText.slice(skillText.indexOf('## 2. Infer before asking'), skillText.indexOf('## 3. Ask'));
  assert.match(inferStep, /the project's documents \*\*outside the repo\*\*/);
  assert.match(inferStep, /the folders the customization below names/);
  assert.match(inferStep, /links in\s+the README, CLAUDE\.md or the bundle to documents outside the repo/);
  assert.match(inferStep, /Cite the document as the source/);
  assert.match(inferStep, /tell the person which documents you read and ask once whether there\s+are more to read first/);
  assert.match(inferStep, /offer once to save it with \/ai1:core-customize-skill/);
  assert.match(inferStep, /Never ask what\s+the repo or those documents answer/);
  assert.doesNotMatch(skillText, /~\/[A-Za-z]/, 'no personal paths in the public plugin');
});

test('okf-project at session start: nothing before the project context starts; then the doubt rule, the gaps and open questions, capped, and no requirement lines; silent on resume [requirements-trim:S1]', () => {
  const { projectRoot, bundleDirectory } = createBundle();
  assert.doesNotMatch(readSessionStart(projectRoot), /Project doubts|Project context \(/);
  initProjectContext(bundleDirectory, { projectTitle: 'Shop', now: FIXED_NOW });
  fillProductSection(bundleDirectory, 'Purpose', 'Sell shoes online.');
  fillProductSection(bundleDirectory, 'Scope', 'Out: a native mobile app.');
  for (const questionText of ['Where is it deployed?', 'Who approves releases?', 'Which payment provider?']) addQuestion(bundleDirectory, { text: questionText, now: FIXED_NOW });
  settleQuestion(bundleDirectory, 'Q01', { status: 'assumed', text: 'containers', now: FIXED_NOW });
  const startedText = readSessionStart(projectRoot);
  assert.match(startedText, /Project doubts: when a decision depends on something neither the code nor the bundle answers/);
  assert.match(startedText, /Project context \(`\.ai1\/okf\/product\.md`, scope and what is out in its `## Scope`\): missing users, constraints, stack and structure, technical vision, run and test, deploy, operations, integrations and data, decision makers\./);
  assert.match(startedText, /\/ai1:okf-interview-project \(never in the middle of a task\)/);
  assert.match(startedText, /- Q01 Where is it deployed\? \(assumed: containers\)\n- Q02 Who approves releases\?\n- \.\.\. and 1 more: `ai1 okf question list`/);
  assert.doesNotMatch(startedText, /[Rr]equirement|req add|R00\d/);
  assert.doesNotMatch(readSessionStart(projectRoot, 'resume'), /Project doubts/);
});

test('modules.okf-project false: no session-start lines and the CLI says it is off; okf keeps working', () => {
  const { projectRoot, bundleDirectory } = createBundle({ modules: { 'okf-project': false } });
  initProjectContext(bundleDirectory, { projectTitle: 'Shop', now: FIXED_NOW });
  assert.equal(isProjectContextEnabled({ features: { okf: true }, modules: { 'okf-project': false } }), false);
  assert.equal(isProjectContextEnabled({ features: { okf: true }, modules: {} }), true);
  assert.equal(isProjectContextEnabled({ features: { okf: false }, modules: {} }), false);
  const sessionStartText = readSessionStart(projectRoot);
  assert.doesNotMatch(sessionStartText, /Project context \(|Project doubts/);
  assert.match(sessionStartText, /OKF bundle at `\.ai1\/okf\/`/, 'okf itself still loads the index');
  const gapsText = execFileSync(process.execPath, [AI1_CLI, 'okf', 'project', 'gaps'], { cwd: projectRoot, encoding: 'utf8' });
  assert.match(gapsText, /^note: the project context is off in this repo \(`modules\.okf-project: false`/);
});

test('ai1 init --disable-modules okf-project writes the switch and keeps the other modules; an unknown module is refused', () => {
  const repoRoot = mkdtempSync(join(tmpdir(), 'ai1-setup-'));
  execFileSync('git', ['-C', repoRoot, 'init', '-q', '-b', 'main']);
  mkdirSync(join(repoRoot, '.ai1'), { recursive: true });
  writeFileSync(join(repoRoot, '.ai1', 'config.json'), JSON.stringify({ version: 2, features: {}, modules: { 'okf-recall': false } }));
  setupRepo(repoRoot, { enabledFeatureIds: ['okf'], disabledModuleIds: ['okf-project'], userSettingsPath: join(mkdtempSync(join(tmpdir(), 'ai1-user-')), 'settings.json') });
  const writtenConfig = JSON.parse(readFileSync(join(repoRoot, '.ai1', 'config.json'), 'utf8'));
  assert.deepEqual(writtenConfig.modules, { 'okf-recall': false, 'okf-project': false });
  assert.throws(() => setupRepo(repoRoot, { enabledFeatureIds: ['okf'], disabledModuleIds: ['nope'] }), /unknown modules: nope/);
});

test('a bundle from the requirements machinery keeps working: questions in place, requirement files untouched, plan-done closes on scenarios and verify only, no requirement hints on edits [requirements-trim:S3]', () => {
  const { projectRoot, bundleDirectory, requirementsDirectory, requirementFiles } = createLegacyBundle();
  const gapMap = buildGapMap(bundleDirectory);
  assert.equal(gapMap.started, true);
  assert.deepEqual(gapMap.questions.map((question) => question.id), ['Q01']);
  assert.equal(gapMap.categories.find((projectCategory) => projectCategory.id === 'deploy').why, 'Q01 pending');
  const runCli = (...cliArguments) => execFileSync(process.execPath, [AI1_CLI, 'okf', 'project', ...cliArguments], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  assert.equal(runCli('question', 'add', '--about', 'users', 'Who else buys?'), 'Q02: open');
  assert.match(readFileSync(join(requirementsDirectory, 'questions.md'), 'utf8'), /## Q02: Who else buys\?/);
  assert.throws(() => readFileSync(join(bundleDirectory, 'questions.md')), /ENOENT/, 'no second questions file');
  assert.throws(() => readFileSync(join(bundleDirectory, 'questions-and-requests.md')), /ENOENT/, 'no second questions file');
  assert.deepEqual(initProjectContext(bundleDirectory, { projectTitle: 'Shop', now: FIXED_NOW }), ['operations.md', 'index.md'], 'only what is missing: the old link covers the questions');
  assert.doesNotMatch(readFileSync(join(bundleDirectory, 'index.md'), 'utf8'), /\[Open questions\]/);
  const planDirectory = join(projectRoot, '.ai1', 'work', 'checkout');
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'plan.md'), '---\ntitle: Checkout\nstatus: approved\nrequirements: [R001, R002]\n---\n\n# Goal\nPay.\n\n# Behaviour\nNone - internal.\n');
  const ranCommands = [];
  const closeResult = closePlan(projectRoot, projectRoot, 'checkout', ['npm test'], { runCommand: (commandText) => { ranCommands.push(commandText); return 0; }, repoFiles: [] });
  assert.equal(closeResult.closed, true);
  assert.equal(closeResult.message, 'plan checkout done (no scenarios; verify green)');
  assert.deepEqual(ranCommands, ['npm test'], 'the requirement check command is not run');
  const editText = runHookEvent('PostToolUse', { session_id: 'session-1', cwd: projectRoot, tool_name: 'Edit', tool_input: { file_path: join(projectRoot, 'src', 'pay.js') } }, hookOptions())?.hookSpecificOutput?.additionalContext ?? '';
  assert.match(editText, /described by `\.ai1\/okf\/payments\.md`/);
  assert.doesNotMatch(editText, /R001|verify/);
  for (const [fileName, fileText] of Object.entries(requirementFiles)) {
    if (fileName !== 'questions.md') assert.equal(readFileSync(join(requirementsDirectory, fileName), 'utf8'), fileText, `${fileName} untouched`);
  }
  assert.deepEqual(validateOkfBundle(bundleDirectory).errors ?? [], []);
});

test('recall: old requirement files are ordinary concepts, an out-of-scope one marked as such and a superseded one left out; no change or out-of-scope hints [requirements-trim:S4]', () => {
  const { projectRoot } = createLegacyBundle();
  const options = hookOptions();
  const sendPrompt = (promptText) => runHookEvent('UserPromptSubmit', { session_id: 'session-1', cwd: projectRoot, prompt: promptText }, options)?.hookSpecificOutput?.additionalContext ?? '';
  assert.match(sendPrompt('haz la native mobile app ahora'), /requirements\/R002-native-mobile-app\.md — R002 Native mobile app \(out of scope\)/);
  assert.match(sendPrompt('al final ya no quiere pay by card'), /requirements\/R001-pay-by-card\.md — R001 Pay by card(?! \(out of scope\))/);
  const giftText = sendPrompt('send gift cards by email to customers');
  assert.doesNotMatch(giftText, /R003/);
  for (const promptText of ['al final ya no quiere pay by card', 'haz la native mobile app ahora']) {
    assert.doesNotMatch(sendPrompt(promptText), /may change|is out of scope: tell the person|req set/);
  }
});

test('maintenance: no requirements-review task, and a person who had muted it gets no error [requirements-trim:S5]', () => {
  assert.deepEqual(MAINTENANCE_TASKS.map((maintenanceTask) => maintenanceTask.id).filter((taskId) => /requirement/.test(taskId)), []);
  const { projectRoot } = createBundle({ features: { okf: true, maintenance: true } });
  writePersonProfile(projectRoot, { tasks: { 'requirements-review': { mode: 'off' } } });
  const config = { features: { okf: true, maintenance: true }, modules: {} };
  assert.equal(shouldShowMaintenanceTask('requirements-review', { config, sharedRoot: projectRoot, projectRoot }), false);
  const reminderDecision = runMaintenanceReminder({ hookInput: { source: 'startup' }, config, projectRoot, sharedRoot: projectRoot, now: new Date('2026-12-05T10:00:00Z') });
  assert.doesNotMatch(reminderDecision?.text || '', /requirement/i);
  const reminderText = readFileSync(fileURLToPath(new URL('../src/maintenance/maintenance-reminder.mjs', import.meta.url)), 'utf8');
  assert.doesNotMatch(reminderText, /requirement/i);
});
