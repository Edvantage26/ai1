// Project context in the knowledge bundle: what the agent must know of any project before working on
// it, kept as ai1 conventions on top of OKF (the spec only demands `type`):
// - `product.md` (`type: Product`, shared with the design feature): one `## <heading>` per category,
//   scope (what is in and what is out) and the technical vision among them.
// - `operations.md` (`type: Operations`): how the project runs in production, one `## <heading>` per
//   topic (deploy, environments, logs, database, access, monitoring, alerts), naming where each secret
//   lives, never its value.
// - `questions.md` (`type: OpenQuestions`): `## Q<nn>: <question>` with status open | assumed |
//   answered. A bundle from before 2026-12-05 keeps it in `requirements/questions.md`, used in place.
// The gap map (clear / partial / missing per category) is computed here, without a model, and read by
// the okf-project SessionStart hook and the `ai1 okf project` CLI. Requirements as numbered files
// (`requirements/R<nnn>-*.md`) were removed on 2026-12-05: old ones stay as plain concepts.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { splitFrontmatter, readFrontmatterField, writeFrontmatterField } from '../core/frontmatter.mjs';
import { listBundleConcepts } from './okf-bundle.mjs';
import { isModuleEnabled } from '../core/config.mjs';
import { describeStackPiecesGap, listProjectStackPieces } from './okf-stack.mjs';

// The switch of the project context in a repo: `"modules": { "okf-project": false }` turns off the
// session-start lines and the setup offer; okf itself keeps working, and `ai1 okf project` still runs
// by hand.
export const PROJECT_CONTEXT_MODULE_ID = 'okf-project';
export function isProjectContextEnabled(config) {
  return Boolean(config) && isModuleEnabled({ id: PROJECT_CONTEXT_MODULE_ID, feature: 'okf' }, config);
}

export const PRODUCT_FILE = 'product.md';
export const QUESTIONS_FILE = 'questions.md';
// Where bundles from before 2026-12-05 keep their requirement files and open questions.
const LEGACY_REQUIREMENTS_DIRECTORY = 'requirements';
const LEGACY_REQUIREMENT_FILE_PATTERN = /^R\d{3,}-.+\.md$/;
export const QUESTION_STATUSES = ['open', 'assumed', 'answered'];
const WRITER_ACTOR = 'process:ai1-okf-project';
const QUESTION_HEADING_PATTERN = /^## (Q\d{2,}): (.*)$/;
const PLACEHOLDER_PATTERN = /\b(TBD|TODO)\b|^\?+$/i;
const TECHNICAL_VISION_TAG = 'technical-vision';

// The categories of the gap map, in the order they are asked and shown. `heading` is the section of
// the Product concept that answers it.
export const PROJECT_CATEGORIES = [
  { id: 'purpose', heading: 'Purpose', label: 'purpose' },
  { id: 'users', heading: 'Users', label: 'users' },
  { id: 'scope', heading: 'Scope', label: 'scope (what is out)' },
  { id: 'constraints', heading: 'Constraints', label: 'constraints' },
  { id: 'stack', heading: 'Stack', label: 'stack and structure' },
  { id: 'technical-vision', heading: 'Technical vision', label: 'technical vision' },
  { id: 'run-test', heading: 'Run and test', label: 'run and test' },
  { id: 'deploy', heading: 'Deploy', label: 'deploy' },
  { id: 'operations', heading: 'Operations', label: 'operations', conceptType: 'Operations' },
  { id: 'stack-pieces', heading: 'Stack pieces', label: 'stack pieces', conceptType: 'Stack' },
  { id: 'integrations-data', heading: 'Integrations and data', label: 'integrations and data' },
  { id: 'decision-makers', heading: 'Decision makers', label: 'decision makers' },
];
const CATEGORY_IDS = new Set(PROJECT_CATEGORIES.map((projectCategory) => projectCategory.id));

export function todayDate(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function nowTimestamp(now = new Date()) {
  return `${now.toISOString().slice(0, 19)}Z`;
}

function padQuestionNumber(questionNumber) {
  return `Q${String(questionNumber).padStart(2, '0')}`;
}

// A frontmatter scalar that YAML reads back as the same string.
function yamlString(text) {
  return JSON.stringify(String(text).replace(/\s+/g, ' ').trim());
}

// --- Product concept ---------------------------------------------------------------------------

// The Product concept: `product.md` when it is one, else the first `type: Product` by path.
// { relativePath, bodyText, others } or null.
export function findProductConcept(bundleDirectory, bundleConcepts = listBundleConcepts(bundleDirectory)) {
  const productConcepts = bundleConcepts.filter((bundleConcept) => bundleConcept.type === 'Product')
    .sort((firstConcept, secondConcept) => firstConcept.relativePath.localeCompare(secondConcept.relativePath));
  if (!productConcepts.length) return null;
  const chosenConcept = productConcepts.find((bundleConcept) => bundleConcept.relativePath === PRODUCT_FILE) || productConcepts[0];
  return { ...chosenConcept, others: productConcepts.filter((bundleConcept) => bundleConcept !== chosenConcept).map((bundleConcept) => bundleConcept.relativePath) };
}

// The text under `## <heading>` (any heading level 2, case-insensitive), up to the next level-2 heading.
export function readSectionText(bodyText, heading) {
  const lines = String(bodyText || '').split(/\r?\n/);
  const headingIndex = lines.findIndex((line) => line.trim().toLowerCase() === `## ${heading.toLowerCase()}`);
  if (headingIndex < 0) return null;
  const sectionLines = [];
  for (const line of lines.slice(headingIndex + 1)) {
    if (/^## /.test(line)) break;
    sectionLines.push(line);
  }
  return sectionLines.join('\n').trim();
}

const PRODUCT_TEMPLATE = (projectTitle, now) => [
  '---',
  'type: Product',
  `title: ${yamlString(`${projectTitle} - product`)}`,
  `description: ${yamlString(`What ${projectTitle} is for, who uses it, its scope and constraints, how it runs and ships, and who decides.`)}`,
  'tags: [product, project-context]',
  'project_context: true',
  `generated: { by: '${WRITER_ACTOR}', at: '${nowTimestamp(now)}' }`,
  '---',
  '',
  ...PROJECT_CATEGORIES.filter((projectCategory) => !projectCategory.conceptType).flatMap((projectCategory) => [`## ${projectCategory.heading}`, '', '']),
].join('\n').trimEnd() + '\n';

// --- Operations concept ------------------------------------------------------------------------

export const OPERATIONS_FILE = 'operations.md';
// The topics of the Operations concept, in order, with the hint the template leaves under each.
export const OPERATIONS_SECTIONS = [
  { heading: 'Deploy', hint: 'How a change reaches production (pipeline, platform, command) and how to roll back.' },
  { heading: 'Environments', hint: 'Each environment, its URL and where it runs (host, platform, project).' },
  { heading: 'Logs', hint: 'How to read production logs and errors (command, dashboard, stream).' },
  { heading: 'Database', hint: 'How to reach each database (tunnel, port, client) and where its backups go.' },
  { heading: 'Access', hint: 'How to get into the servers or containers (SSH alias, console) and who can.' },
  { heading: 'Monitoring', hint: 'What is watched (uptime, jobs, backups) and where.' },
  { heading: 'Alerts', hint: 'Where alerts go (channel) and who acts on them.' },
];

// A section with something written in it: the template's hint comments do not count.
function hasSectionContent(sectionText) {
  return Boolean(String(sectionText || '').replace(/<!--[\s\S]*?-->/g, '').trim());
}

// The Operations concept: `operations.md` when it is one, else the first `type: Operations` by path.
export function findOperationsConcept(bundleDirectory, bundleConcepts = listBundleConcepts(bundleDirectory)) {
  const operationsConcepts = bundleConcepts.filter((bundleConcept) => bundleConcept.type === 'Operations')
    .sort((firstConcept, secondConcept) => firstConcept.relativePath.localeCompare(secondConcept.relativePath));
  return operationsConcepts.find((bundleConcept) => bundleConcept.relativePath === OPERATIONS_FILE) || operationsConcepts[0] || null;
}

// Which topics of the Operations concept are written, empty, or only a placeholder.
function describeOperationsSections(operationsConcept) {
  const sectionTexts = OPERATIONS_SECTIONS.map((operationsSection) => ({ heading: operationsSection.heading, text: readSectionText(operationsConcept.bodyText, operationsSection.heading) }));
  return {
    empty: sectionTexts.filter((sectionText) => !hasSectionContent(sectionText.text)).map((sectionText) => sectionText.heading),
    placeholder: sectionTexts.filter((sectionText) => hasSectionContent(sectionText.text) && PLACEHOLDER_PATTERN.test(sectionText.text.replace(/<!--[\s\S]*?-->/g, ''))).map((sectionText) => sectionText.heading),
  };
}

const OPERATIONS_TEMPLATE = (projectTitle, now) => [
  '---',
  'type: Operations',
  `title: ${yamlString(`${projectTitle} - operations`)}`,
  `description: ${yamlString(`How ${projectTitle} is deployed and run in production: environments, logs, databases, access, monitoring and alerts.`)}`,
  'tags: [operations, project-context]',
  `generated: { by: '${WRITER_ACTOR}', at: '${nowTimestamp(now)}' }`,
  '---',
  '',
  'The exact command or place for each topic. Secrets: name where each one lives (secret manager item,',
  'platform environment), never its value. Write "none" when the project has no such thing.',
  '',
  ...OPERATIONS_SECTIONS.flatMap((operationsSection) => [`## ${operationsSection.heading}`, '', `<!-- ${operationsSection.hint} -->`, '']),
].join('\n').trimEnd() + '\n';

// --- Open questions ----------------------------------------------------------------------------

// `questions.md` at the bundle root; a bundle that only has the old `requirements/questions.md` keeps
// using it. { filePath, relativePath }.
function locateQuestionsFile(bundleDirectory) {
  const legacyRelativePath = `${LEGACY_REQUIREMENTS_DIRECTORY}/${QUESTIONS_FILE}`;
  if (!existsSync(join(bundleDirectory, QUESTIONS_FILE)) && existsSync(join(bundleDirectory, legacyRelativePath))) {
    return { filePath: join(bundleDirectory, legacyRelativePath), relativePath: legacyRelativePath };
  }
  return { filePath: join(bundleDirectory, QUESTIONS_FILE), relativePath: QUESTIONS_FILE };
}

const QUESTIONS_HEADER = (now) => [
  '---',
  'type: OpenQuestions',
  'title: Open questions',
  'description: Doubts still open, each with who to ask (the person, a client, the team) and what it is about, and the assumptions the work goes on with until they answer.',
  'tags: [project-context, questions]',
  `generated: { by: '${WRITER_ACTOR}', at: '${nowTimestamp(now)}' }`,
  '---',
  '',
  'Change it with `ai1 okf project question add|assume|answer`, not by hand; `ai1 okf project question list --ask <who>` gives what to ask someone.',
  '',
].join('\n');

// Every question: { id, number, text, status, about, ask, asked, assumption, answer }. `about` is a
// category of the gap map or a concept path of the bundle; `ask` who has to answer it (a contact's name,
// "the team"...), empty when it is the person.
export function listQuestions(bundleDirectory) {
  const { filePath } = locateQuestionsFile(bundleDirectory);
  if (!existsSync(filePath)) return [];
  const questions = [];
  let currentQuestion = null;
  for (const line of splitFrontmatter(readFileSync(filePath, 'utf8')).bodyText.split(/\r?\n/)) {
    const headingMatch = QUESTION_HEADING_PATTERN.exec(line);
    if (headingMatch) {
      currentQuestion = { id: headingMatch[1], number: Number(headingMatch[1].slice(1)), text: headingMatch[2].trim(), status: 'open', about: '', ask: '', asked: '', assumption: '', answer: '' };
      questions.push(currentQuestion);
      continue;
    }
    const fieldMatch = /^- (status|about|ask|asked|assumption|answer): (.*)$/.exec(line);
    if (currentQuestion && fieldMatch) currentQuestion[fieldMatch[1]] = fieldMatch[2].trim();
  }
  return questions;
}

function renderQuestions(questions, now) {
  return QUESTIONS_HEADER(now) + questions.map((question) => [
    `## ${question.id}: ${question.text}`,
    '',
    `- status: ${question.status}`,
    ...(question.about ? [`- about: ${question.about}`] : []),
    ...(question.ask ? [`- ask: ${question.ask}`] : []),
    `- asked: ${question.asked}`,
    ...(question.assumption ? [`- assumption: ${question.assumption}`] : []),
    ...(question.answer ? [`- answer: ${question.answer}`] : []),
    '',
  ].join('\n')).join('\n');
}

// Writes the questions where they are read from; returns that path relative to the bundle.
function writeQuestions(bundleDirectory, questions, now) {
  const { filePath, relativePath } = locateQuestionsFile(bundleDirectory);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, renderQuestions(questions, now));
  return relativePath;
}

// `about` a gap-map category or the path of a concept of the bundle (`features/booking.md`); `ask` who
// has to answer it. The first question of a bundle creates `questions.md` and links it from the root
// index, with or without the project context started.
export function addQuestion(bundleDirectory, { text, about = '', ask = '', now = new Date() }) {
  const questionText = String(text || '').replace(/\s+/g, ' ').trim();
  if (!questionText) throw new Error('a question needs its text');
  const aboutTarget = String(about || '').trim().split('\\').join('/');
  if (aboutTarget && !CATEGORY_IDS.has(aboutTarget) && !(aboutTarget.endsWith('.md') && !aboutTarget.split('/').includes('..') && existsSync(join(bundleDirectory, aboutTarget)))) {
    throw new Error(`--about must be one of ${[...CATEGORY_IDS].join(', ')} or the path of a concept of the bundle (features/x.md)`);
  }
  const askedPerson = String(ask || '').replace(/\s+/g, ' ').trim();
  const isNewFile = !existsSync(locateQuestionsFile(bundleDirectory).filePath);
  const questions = listQuestions(bundleDirectory);
  const questionId = padQuestionNumber(Math.max(0, ...questions.map((question) => question.number)) + 1);
  const relativePath = writeQuestions(bundleDirectory, [...questions, { id: questionId, number: 0, text: questionText, status: 'open', about: aboutTarget, ask: askedPerson, asked: todayDate(now), assumption: '', answer: '' }], now);
  if (isNewFile) linkFromRootIndex(bundleDirectory, [[relativePath, QUESTIONS_INDEX_LINE(relativePath)]]);
  return { id: questionId, relativePath };
}

// The questions still to ask `ask` (case-insensitive; '' = every pending one), open and assumed.
export function listPendingQuestions(bundleDirectory, { ask = '' } = {}) {
  const askedPerson = String(ask || '').trim().toLowerCase();
  return listQuestions(bundleDirectory).filter((question) => question.status !== 'answered' && (!askedPerson || question.ask.toLowerCase() === askedPerson));
}

// `assume`: the agent works on an assumption until the person confirms; `answer`: the question is
// settled, and `where` names the concept the answer went into.
export function settleQuestion(bundleDirectory, questionId, { status, text, where = '', now = new Date() }) {
  if (!['assumed', 'answered'].includes(status)) throw new Error('a question is settled as assumed or answered');
  const settledText = String(text || '').replace(/\s+/g, ' ').trim();
  if (!settledText) throw new Error(`${status === 'assumed' ? 'assume' : 'answer'} needs its text`);
  const questions = listQuestions(bundleDirectory);
  const question = questions.find((candidateQuestion) => candidateQuestion.id.toLowerCase() === String(questionId).toLowerCase());
  if (!question) throw new Error(`no question ${questionId} in ${locateQuestionsFile(bundleDirectory).relativePath}`);
  const previousAssumption = question.status === 'assumed' ? question.assumption : '';
  question.status = status;
  if (status === 'assumed') question.assumption = `${settledText} (${todayDate(now)})`;
  else question.answer = `${settledText} (${todayDate(now)}${where ? `, in ${where}` : ''})`;
  const relativePath = writeQuestions(bundleDirectory, questions, now);
  return { id: question.id, relativePath, previousAssumption: status === 'answered' ? previousAssumption : '' };
}

// --- Gap map -----------------------------------------------------------------------------------

// The Product concept was made the project context (`project_context: true`, written by init), not
// only the user profiles and tone of the design feature.
function isProjectContextProduct(product) {
  return readFrontmatterField(product?.frontmatterText, 'project_context') === 'true';
}

// A bundle from before 2026-12-05 with requirement files: its project context counts as started.
function hasLegacyRequirements(bundleDirectory) {
  const directoryPath = join(bundleDirectory, LEGACY_REQUIREMENTS_DIRECTORY);
  return existsSync(directoryPath) && readdirSync(directoryPath).some((fileName) => LEGACY_REQUIREMENT_FILE_PATTERN.test(fileName));
}

// A decision concept tagged `technical-vision` that was not replaced answers the technical vision.
function hasTechnicalVisionDecision(bundleConcepts) {
  return bundleConcepts.some((bundleConcept) => bundleConcept.type === 'Decision'
    && readFrontmatterField(bundleConcept.frontmatterText, 'tags').split(/[\s,[\]]+/).includes(TECHNICAL_VISION_TAG)
    && readFrontmatterField(bundleConcept.frontmatterText, 'decision_state') !== 'replaced');
}

// { started, product, others, categories: [{ id, label, status: clear|partial|missing, why }],
//   questions }. `started`: the project has a Product concept marked `project_context: true` (or old
// requirement files), so gaps are worth a line at session start; a Product concept of the design
// feature alone does not start it.
export function buildGapMap(bundleDirectory, { verifyCommands = [], stackCatalogPieceCount = 0 } = {}) {
  const bundleConcepts = existsSync(bundleDirectory) ? listBundleConcepts(bundleDirectory) : [];
  const product = findProductConcept(bundleDirectory, bundleConcepts);
  const questions = listQuestions(bundleDirectory);
  const pendingQuestions = questions.filter((question) => question.status !== 'answered');
  const operationsConcept = findOperationsConcept(bundleDirectory, bundleConcepts);
  const categories = PROJECT_CATEGORIES.map((projectCategory) => {
    const sectionText = product ? readSectionText(product.bodyText, projectCategory.heading) : null;
    let hasAnswer = Boolean(sectionText);
    const pendingAbout = pendingQuestions.filter((question) => question.about === projectCategory.id);
    if (projectCategory.id === 'deploy' && operationsConcept && hasSectionContent(readSectionText(operationsConcept.bodyText, 'Deploy'))) hasAnswer = true;
    if (projectCategory.id === 'operations' && operationsConcept) return describeOperationsCategory(projectCategory, operationsConcept, pendingAbout);
    if (projectCategory.id === 'stack-pieces') return { id: projectCategory.id, label: projectCategory.label, ...describeStackPiecesGap(listProjectStackPieces(bundleDirectory), stackCatalogPieceCount) };
    if (projectCategory.id === 'technical-vision' && hasTechnicalVisionDecision(bundleConcepts)) hasAnswer = true;
    if (projectCategory.id === 'run-test' && verifyCommands.length) hasAnswer = true;
    if (!hasAnswer) return { id: projectCategory.id, label: projectCategory.label, status: 'missing', why: pendingAbout.length ? `${pendingAbout.map((question) => question.id).join(', ')} pending` : 'not written' };
    if (sectionText && PLACEHOLDER_PATTERN.test(sectionText)) return { id: projectCategory.id, label: projectCategory.label, status: 'partial', why: 'placeholder (TBD/TODO)' };
    if (pendingAbout.length) return { id: projectCategory.id, label: projectCategory.label, status: 'partial', why: `${pendingAbout.map((question) => question.id).join(', ')} pending` };
    return { id: projectCategory.id, label: projectCategory.label, status: 'clear', why: '' };
  });
  return {
    started: isProjectContextProduct(product) || hasLegacyRequirements(bundleDirectory),
    product: product?.relativePath || null,
    others: product?.others || [],
    categories,
    questions,
  };
}

// The operations category from the Operations concept: clear when every topic is written, partial
// naming the empty ones, missing when none is.
function describeOperationsCategory(projectCategory, operationsConcept, pendingAbout) {
  const { empty, placeholder } = describeOperationsSections(operationsConcept);
  const categoryOf = (status, why) => ({ id: projectCategory.id, label: projectCategory.label, status, why });
  const pendingText = pendingAbout.length ? `${pendingAbout.map((question) => question.id).join(', ')} pending` : '';
  if (empty.length === OPERATIONS_SECTIONS.length) return categoryOf('missing', pendingText || `${operationsConcept.relativePath.split('\\').join('/')} is empty`);
  const whyParts = [empty.length ? `empty: ${empty.join(', ')}` : '', placeholder.length ? `placeholder: ${placeholder.join(', ')}` : '', pendingText].filter(Boolean);
  return whyParts.length ? categoryOf('partial', whyParts.join('; ')) : categoryOf('clear', '');
}
// Creates the Product concept (with one empty section per category), the Operations concept (one
// empty section per topic) and the open questions file when missing, and links them from the bundle's
// root index (an old `requirements/` link already covers the questions). Returns the paths it wrote.
export function initProjectContext(bundleDirectory, { projectTitle, now = new Date() }) {
  if (!existsSync(join(bundleDirectory, 'index.md'))) throw new Error('there is no knowledge bundle yet: create it first (/ai1:okf-maintain-knowledge, produce mode)');
  const writtenPaths = [];
  const existingProduct = findProductConcept(bundleDirectory);
  if (!existingProduct) {
    writeFileSync(join(bundleDirectory, PRODUCT_FILE), PRODUCT_TEMPLATE(projectTitle, now));
    writtenPaths.push(PRODUCT_FILE);
  } else if (!isProjectContextProduct(existingProduct)) {
    const productPath = join(bundleDirectory, existingProduct.relativePath);
    writeFileSync(productPath, writeFrontmatterField(readFileSync(productPath, 'utf8'), 'project_context', 'true'));
    writtenPaths.push(existingProduct.relativePath.split('\\').join('/'));
  }
  if (!findOperationsConcept(bundleDirectory)) {
    writeFileSync(join(bundleDirectory, OPERATIONS_FILE), OPERATIONS_TEMPLATE(projectTitle, now));
    writtenPaths.push(OPERATIONS_FILE);
  }
  if (!existsSync(locateQuestionsFile(bundleDirectory).filePath)) writtenPaths.push(writeQuestions(bundleDirectory, [], now));
  const questionsRelativePath = locateQuestionsFile(bundleDirectory).relativePath;
  const linkedIndex = linkFromRootIndex(bundleDirectory, [
    [PRODUCT_FILE, `* [Product](${PRODUCT_FILE}) - what the project is for, its users, scope, constraints, how it runs and ships, who decides.`],
    [OPERATIONS_FILE, `* [Operations](${OPERATIONS_FILE}) - how it is deployed and run in production: environments, logs, databases, access, monitoring, alerts.`],
    [questionsRelativePath, QUESTIONS_INDEX_LINE(questionsRelativePath)],
  ]);
  if (linkedIndex) writtenPaths.push('index.md');
  return writtenPaths;
}

const QUESTIONS_INDEX_LINE = (questionsRelativePath) => `* [Open questions](${questionsRelativePath}) - doubts still open, by who to ask, and the assumptions in use.`;

// Appends to the bundle's root index the `[target, line]` links it does not have yet (an old
// `requirements/` link covers the questions); true when it wrote. No root index, nothing to do.
function linkFromRootIndex(bundleDirectory, links) {
  const rootIndexPath = join(bundleDirectory, 'index.md');
  if (!existsSync(rootIndexPath)) return false;
  const rootIndexText = readFileSync(rootIndexPath, 'utf8');
  const missingLinks = links.filter(([linkTarget]) => !rootIndexText.includes(`](${linkTarget}`) && !(linkTarget.startsWith(`${LEGACY_REQUIREMENTS_DIRECTORY}/`) && rootIndexText.includes(`](${LEGACY_REQUIREMENTS_DIRECTORY}/`)));
  if (!missingLinks.length) return false;
  writeFileSync(rootIndexPath, `${rootIndexText.trimEnd()}\n${missingLinks.map(([, linkLine]) => linkLine).join('\n')}\n`);
  return true;
}
