// Project context in the knowledge bundle: what the agent must know of any project before working on
// it, kept as ai1 conventions on top of OKF (the spec only demands `type`):
// - `product.md` (`type: Product`, shared with the design feature): one `## <heading>` per category,
//   scope (what is in and what is out) and the technical vision among them.
// - `operations.md` (`type: Operations`): how the project runs in production, one `## <heading>` per
//   topic (deploy, environments, logs, database, access, monitoring, alerts), naming where each secret
//   lives, never its value.
// - `questions-and-requests.md` (`type: QuestionsAndRequests`): what is pending with someone, by who
//   has to answer or do it. `## Q<nn>: <question>` open | assumed | answered, `## R<nn>: <request>` open
//   | done | canceled. An older bundle keeps `questions.md` (2026-12) or `requirements/questions.md`
//   (before 2026-12-05), used in place.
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
export const QUESTIONS_AND_REQUESTS_FILE = 'questions-and-requests.md';
// Where older bundles keep their questions, read and written in place.
const LEGACY_QUESTIONS_FILES = ['questions.md', 'requirements/questions.md'];
// Where bundles from before 2026-12-05 keep their requirement files and open questions.
const LEGACY_REQUIREMENTS_DIRECTORY = 'requirements';
const LEGACY_REQUIREMENT_FILE_PATTERN = /^R\d{3,}-.+\.md$/;
export const QUESTION_STATUSES = ['open', 'assumed', 'answered'];
export const REQUEST_STATUSES = ['open', 'done', 'canceled'];
const WRITER_ACTOR = 'process:ai1-okf-project';
const ITEM_HEADING_PATTERN = /^## ([QR]\d{2,}): (.*)$/;
const ITEM_FIELD_PATTERN = /^- (status|about|ask|blocks|asked|assumption|answer|done|canceled): (.*)$/;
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

function padItemNumber(idPrefix, itemNumber) {
  return `${idPrefix}${String(itemNumber).padStart(2, '0')}`;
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

// --- Questions and requests ------------------------------------------------------------------

// `questions-and-requests.md` at the bundle root; an older bundle keeps its `questions.md` or
// `requirements/questions.md` in place. { filePath, relativePath }.
function locateQuestionsFile(bundleDirectory) {
  const relativePath = [QUESTIONS_AND_REQUESTS_FILE, ...LEGACY_QUESTIONS_FILES].find((candidatePath) => existsSync(join(bundleDirectory, candidatePath))) || QUESTIONS_AND_REQUESTS_FILE;
  return { filePath: join(bundleDirectory, relativePath), relativePath };
}

const QUESTIONS_HEADER = (now) => [
  '---',
  'type: QuestionsAndRequests',
  'title: Questions and requests',
  'description: What is pending with someone - doubts to answer and things to do or send - each with who it is for and what it is about, the assumptions the work goes on with, and what each blocks.',
  'tags: [project-context, questions, requests]',
  `generated: { by: '${WRITER_ACTOR}', at: '${nowTimestamp(now)}' }`,
  '---',
  '',
  'Change it with `ai1 okf question add|assume|answer` and `ai1 okf request add|done|cancel`, not by hand; `ai1 okf question list --ask <who>` gives everything pending with someone.',
  '',
].join('\n');

const isPendingItem = (item) => item.kind === 'question' ? item.status !== 'answered' : item.status === 'open';

// Every question and request: { id, kind, number, text, status, about, ask, blocks, asked, assumption,
// answer, done, canceled }. `about` is a category of the gap map or a concept path of the bundle; `ask`
// who has to answer or do it (a contact's name, "the team"...), empty for a question of the person;
// `blocks` what a request holds up.
export function listQuestionsAndRequests(bundleDirectory) {
  const { filePath } = locateQuestionsFile(bundleDirectory);
  if (!existsSync(filePath)) return [];
  const items = [];
  let currentItem = null;
  for (const line of splitFrontmatter(readFileSync(filePath, 'utf8')).bodyText.split(/\r?\n/)) {
    const headingMatch = ITEM_HEADING_PATTERN.exec(line);
    if (headingMatch) {
      currentItem = { id: headingMatch[1], kind: headingMatch[1].startsWith('R') ? 'request' : 'question', number: Number(headingMatch[1].slice(1)), text: headingMatch[2].trim(), status: 'open', about: '', ask: '', blocks: '', asked: '', assumption: '', answer: '', done: '', canceled: '' };
      items.push(currentItem);
      continue;
    }
    const fieldMatch = ITEM_FIELD_PATTERN.exec(line);
    if (currentItem && fieldMatch) currentItem[fieldMatch[1]] = fieldMatch[2].trim();
  }
  return items;
}

export function listQuestions(bundleDirectory) {
  return listQuestionsAndRequests(bundleDirectory).filter((item) => item.kind === 'question');
}

// What is still pending with `ask` (case-insensitive; '' = everything pending): open and assumed
// questions, open requests.
export function listPendingItems(bundleDirectory, { ask = '' } = {}) {
  const askedPerson = String(ask || '').trim().toLowerCase();
  return listQuestionsAndRequests(bundleDirectory).filter((item) => isPendingItem(item) && (!askedPerson || item.ask.toLowerCase() === askedPerson));
}

function renderItem(item) {
  return [
    `## ${item.id}: ${item.text}`,
    '',
    `- status: ${item.status}`,
    ...['about', 'ask', 'blocks'].filter((fieldName) => item[fieldName]).map((fieldName) => `- ${fieldName}: ${item[fieldName]}`),
    `- asked: ${item.asked}`,
    ...['assumption', 'answer', 'done', 'canceled'].filter((fieldName) => item[fieldName]).map((fieldName) => `- ${fieldName}: ${item[fieldName]}`),
    '',
  ].join('\n');
}

// Pending items first, the closed ones under `# Closed` so they do not get in the way; questions before
// requests, each by number.
function renderQuestions(items, now) {
  const sortedItems = [...items].sort((firstItem, secondItem) => firstItem.kind.localeCompare(secondItem.kind) || firstItem.number - secondItem.number);
  const closedItems = sortedItems.filter((item) => !isPendingItem(item));
  return `${QUESTIONS_HEADER(now)}\n` + [
    ...sortedItems.filter(isPendingItem).map(renderItem),
    ...(closedItems.length ? ['# Closed\n', ...closedItems.map(renderItem)] : []),
  ].join('\n');
}

// Writes the items where they are read from; returns that path relative to the bundle.
function writeQuestions(bundleDirectory, items, now) {
  const { filePath, relativePath } = locateQuestionsFile(bundleDirectory);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, renderQuestions(items, now));
  return relativePath;
}

const normalizeText = (rawText) => String(rawText || '').replace(/\s+/g, ' ').trim();

// A question (`Q<nn>`) or a request (`R<nn>`, always for someone). `about` a gap-map category or the
// path of a concept of the bundle (`features/booking.md`); `ask` who has to answer or do it; `blocks`
// what a request holds up. The first item of a bundle creates the file and links it from the root
// index, with or without the project context started.
function addItem(bundleDirectory, { kind, text, about = '', ask = '', blocks = '', now = new Date() }) {
  const itemText = normalizeText(text);
  if (!itemText) throw new Error(`a ${kind} needs its text`);
  const aboutTarget = String(about || '').trim().split('\\').join('/');
  if (aboutTarget && !CATEGORY_IDS.has(aboutTarget) && !(aboutTarget.endsWith('.md') && !aboutTarget.split('/').includes('..') && existsSync(join(bundleDirectory, aboutTarget)))) {
    throw new Error(`--about must be one of ${[...CATEGORY_IDS].join(', ')} or the path of a concept of the bundle (features/x.md)`);
  }
  const askedPerson = normalizeText(ask);
  if (kind === 'request' && !askedPerson) throw new Error('a request needs who has to do it: --ask "<who>"');
  const isNewFile = !existsSync(locateQuestionsFile(bundleDirectory).filePath);
  const items = listQuestionsAndRequests(bundleDirectory);
  const idPrefix = kind === 'request' ? 'R' : 'Q';
  const itemNumber = Math.max(0, ...items.filter((item) => item.kind === kind).map((item) => item.number)) + 1;
  const itemId = padItemNumber(idPrefix, itemNumber);
  const relativePath = writeQuestions(bundleDirectory, [...items, { id: itemId, kind, number: itemNumber, text: itemText, status: 'open', about: aboutTarget, ask: askedPerson, blocks: kind === 'request' ? normalizeText(blocks) : '', asked: todayDate(now), assumption: '', answer: '', done: '', canceled: '' }], now);
  if (isNewFile) linkFromRootIndex(bundleDirectory, [[relativePath, QUESTIONS_INDEX_LINE(relativePath)]]);
  return { id: itemId, relativePath };
}

export function addQuestion(bundleDirectory, options) {
  return addItem(bundleDirectory, { ...options, kind: 'question' });
}

export function addRequest(bundleDirectory, options) {
  return addItem(bundleDirectory, { ...options, kind: 'request' });
}

function findItem(items, itemId, kind, bundleDirectory) {
  const item = items.find((candidateItem) => candidateItem.id.toLowerCase() === String(itemId).toLowerCase());
  if (!item) throw new Error(`no ${kind} ${itemId} in ${locateQuestionsFile(bundleDirectory).relativePath}`);
  if (item.kind !== kind) throw new Error(`${item.id} is a ${item.kind}, not a ${kind}`);
  return item;
}

// `assume`: the agent works on an assumption until the person confirms; `answer`: the question is
// settled, and `where` names the concept the answer went into.
export function settleQuestion(bundleDirectory, questionId, { status, text, where = '', now = new Date() }) {
  if (!['assumed', 'answered'].includes(status)) throw new Error('a question is settled as assumed or answered');
  const settledText = normalizeText(text);
  if (!settledText) throw new Error(`${status === 'assumed' ? 'assume' : 'answer'} needs its text`);
  const items = listQuestionsAndRequests(bundleDirectory);
  const question = findItem(items, questionId, 'question', bundleDirectory);
  const previousAssumption = question.status === 'assumed' ? question.assumption : '';
  question.status = status;
  if (status === 'assumed') question.assumption = `${settledText} (${todayDate(now)})`;
  else question.answer = `${settledText} (${todayDate(now)}${where ? `, in ${where}` : ''})`;
  const relativePath = writeQuestions(bundleDirectory, items, now);
  return { id: question.id, relativePath, previousAssumption: status === 'answered' ? previousAssumption : '' };
}

// `done`: what was asked was done or sent, with a note (and `where`, when what came changed a
// concept); `canceled`: no longer needed, with why.
export function closeRequest(bundleDirectory, requestId, { status, text, where = '', now = new Date() }) {
  if (!['done', 'canceled'].includes(status)) throw new Error('a request is closed as done or canceled');
  const closingText = normalizeText(text);
  if (!closingText) throw new Error(`${status === 'done' ? 'done' : 'cancel'} needs its note`);
  const items = listQuestionsAndRequests(bundleDirectory);
  const request = findItem(items, requestId, 'request', bundleDirectory);
  request.status = status;
  request[status] = `${closingText} (${todayDate(now)}${where ? `, in ${where}` : ''})`;
  const relativePath = writeQuestions(bundleDirectory, items, now);
  return { id: request.id, relativePath };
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
  const items = listQuestionsAndRequests(bundleDirectory);
  const questions = items.filter((item) => item.kind === 'question');
  const pendingQuestions = questions.filter(isPendingItem);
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
    items,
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

const QUESTIONS_INDEX_LINE = (questionsRelativePath) => `* [Questions and requests](${questionsRelativePath}) - doubts and requests still open, by who has to answer or do them.`;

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
