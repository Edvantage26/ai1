// The storyboard of a change: `.ai1/storyboards/<slug>/` in the main checkout (git-ignored), with
// `steps.json` (the contract every publisher reads) and the copied screenshots in `images/`.
// The agent captures with whatever browser tool it has; ai1 only receives the image files.

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { tryGit } from '../core/git.mjs';
import { STORYBOARDS_DIRECTORY } from '../core/config.mjs';
import { readGitDirectories } from '../core/project-roots.mjs';
import { readJsonFileIfValid, writeJsonFile } from '../core/json-file.mjs';
import { ensureDirectoryIgnoredByItself, listWorkPlans, isPlanFinished } from '../sizing/sizing-work.mjs';
import { listWorktreeStates } from '../worktrees/worktree-state.mjs';

export const STORYBOARD_VERSION = 1;
export const STEPS_FILE_NAME = 'steps.json';
export const IMAGES_FOLDER_NAME = 'images';
export const VARIANTS = ['before', 'after'];
export const VIEWPORTS = ['desktop', 'mobile'];
export const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];
// Free texts (step detail, section, file card) are meant to be short: over this, `add`/`file` warn.
export const MAX_SHORT_TEXT_LENGTH = 200;
const BEFORE_WORKTREE_SUFFIX = '-before';
const MAX_STEP_ID_LENGTH = 48;

export function storyboardDirectory(mainRoot, slug) {
  return join(mainRoot, STORYBOARDS_DIRECTORY, slug);
}

// The worktree this checkout is, by its recorded state or its folder name; null in the main checkout.
function currentWorktreeName(treeRoot, mainRoot) {
  if (treeRoot === mainRoot) return null;
  const commonDirectory = readGitDirectories(mainRoot)?.commonDirectory;
  const recordedWorktree = commonDirectory
    ? listWorktreeStates(commonDirectory).find((worktreeState) => worktreeState.path === treeRoot)
    : null;
  return recordedWorktree?.name ?? basename(treeRoot);
}

// --slug, else the current worktree (a `<name>-before` worktree feeds `<name>`), else the only open plan.
export function resolveStoryboardSlug({ treeRoot, mainRoot, requestedSlug }) {
  if (requestedSlug) return requestedSlug;
  const worktreeName = currentWorktreeName(treeRoot, mainRoot);
  if (worktreeName) {
    return worktreeName.endsWith(BEFORE_WORKTREE_SUFFIX) ? worktreeName.slice(0, -BEFORE_WORKTREE_SUFFIX.length) : worktreeName;
  }
  const openPlans = listWorkPlans(mainRoot).filter((workPlan) => !isPlanFinished(workPlan));
  if (openPlans.length === 1) return openPlans[0].slug;
  throw new Error('cannot tell which storyboard this is: pass --slug <name> (the worktree or plan name)');
}

export function stepIdFromCaption(stepCaption) {
  return stepCaption.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_STEP_ID_LENGTH).replace(/-+$/, '');
}

export function readStoryboard(storyboardPath) {
  return readJsonFileIfValid(join(storyboardPath, STEPS_FILE_NAME));
}

export function emptyStoryboard(slug) {
  return { version: STORYBOARD_VERSION, title: slug, created_at: new Date().toISOString(), steps: [] };
}

// One warning per given text over MAX_SHORT_TEXT_LENGTH; `namedTexts` maps an option name to its text.
export function longTextWarnings(namedTexts) {
  return Object.entries(namedTexts)
    .filter(([, givenText]) => typeof givenText === 'string' && givenText.trim().length > MAX_SHORT_TEXT_LENGTH)
    .map(([optionName, givenText]) => `${optionName} is ${givenText.trim().length} characters; keep it to one or two short lines (${MAX_SHORT_TEXT_LENGTH} max)`);
}

function requireChoice(optionName, optionValue, allowedValues) {
  if (!allowedValues.includes(optionValue)) throw new Error(`${optionName} must be one of ${allowedValues.join(', ')} (got "${optionValue}")`);
}

// The step with that id (from --id, else the caption), appended at the end when new; `section` set
// when given, kept otherwise. Returns { storyboardStep, isNewStep }.
export function findOrCreateStep(storyboard, { caption, stepId, section }) {
  const resolvedStepId = stepId || stepIdFromCaption(caption) || `step-${storyboard.steps.length + 1}`;
  let storyboardStep = storyboard.steps.find((existingStep) => existingStep.id === resolvedStepId);
  const isNewStep = !storyboardStep;
  if (isNewStep) {
    storyboardStep = { id: resolvedStepId, caption: caption.trim(), captures: [] };
    storyboard.steps.push(storyboardStep);
  }
  if (section?.trim()) storyboardStep.section = section.trim();
  return { storyboardStep, isNewStep };
}

// Adds one capture to the step with that id (created at the end when new). The same step, variant and
// viewport again replaces the image. Returns { storyboard, step, imagePath, warnings }.
export function addCapture(storyboardPath, slug, { caption, imageFile, variant = 'after', viewport = 'desktop', detail, section, stepId, title, base }) {
  if (!caption?.trim()) throw new Error('--step "<what the user does or sees>" is required');
  if (!imageFile || !existsSync(imageFile) || !statSync(imageFile).isFile()) throw new Error(`--image must be an existing image file (got "${imageFile ?? ''}")`);
  const imageExtension = extname(imageFile).toLowerCase();
  requireChoice('--image extension', imageExtension, IMAGE_EXTENSIONS);
  requireChoice('--variant', variant, VARIANTS);
  requireChoice('--viewport', viewport, VIEWPORTS);

  ensureDirectoryIgnoredByItself(dirname(storyboardPath));
  const storyboard = readStoryboard(storyboardPath) ?? emptyStoryboard(slug);
  if (title) storyboard.title = title;
  if (base) storyboard.base = base;
  const { storyboardStep, isNewStep } = findOrCreateStep(storyboard, { caption, stepId, section });
  if (!isNewStep && variant === 'after') storyboardStep.caption = caption.trim();
  if (variant === 'before') storyboardStep.before_caption = caption.trim();
  if (detail) storyboardStep.detail = detail;

  const imageRelativePath = `${IMAGES_FOLDER_NAME}/${storyboardStep.id}-${variant}-${viewport}${imageExtension}`;
  const sourcePath = resolve(imageFile);
  const sourceStats = statSync(sourcePath);
  mkdirSync(join(storyboardPath, IMAGES_FOLDER_NAME), { recursive: true });
  copyFileSync(imageFile, join(storyboardPath, imageRelativePath));
  storyboardStep.captures = storyboardStep.captures
    .filter((existingCapture) => !(existingCapture.variant === variant && existingCapture.viewport === viewport))
    .concat({ variant, viewport, image: imageRelativePath, source: { path: sourcePath, size: sourceStats.size, mtime_ms: sourceStats.mtimeMs } });
  storyboard.updated_at = new Date().toISOString();
  writeJsonFile(join(storyboardPath, STEPS_FILE_NAME), storyboard);
  return { storyboard, step: storyboardStep, imagePath: imageRelativePath, warnings: longTextWarnings({ '--detail': detail, '--section': section }) };
}

// Findings about a step (from /ai1-design:design-review-usability): `notes` on the step, each
// { id, severity, text, profile?, fix?, viewport? }. Additive, so STORYBOARD_VERSION stays 1.
export const NOTE_SEVERITIES = ['P0', 'P1', 'P2', 'P3'];

export function addStepNote(storyboardPath, { stepId, severity, text, profile, fix, viewport }) {
  const storyboard = readStoryboard(storyboardPath);
  if (!storyboard?.steps?.length) throw new Error(`no storyboard in ${storyboardPath}: record it first with \`ai1 storyboard add\``);
  if (!text?.trim()) throw new Error('--text "<what the user would run into>" is required');
  requireChoice('--severity', severity, NOTE_SEVERITIES);
  if (viewport !== undefined) requireChoice('--viewport', viewport, VIEWPORTS);
  const storyboardStep = storyboard.steps.find((existingStep) => existingStep.id === stepId);
  if (!storyboardStep) throw new Error(`no step "${stepId ?? ''}" in this storyboard; step ids: ${storyboard.steps.map((existingStep) => existingStep.id).join(', ')}`);
  const noteCount = storyboard.steps.reduce((countSoFar, existingStep) => countSoFar + (existingStep.notes?.length ?? 0), 0);
  const stepNote = { id: `n${noteCount + 1}`, severity, text: text.trim() };
  if (profile?.trim()) stepNote.profile = profile.trim();
  if (fix?.trim()) stepNote.fix = fix.trim();
  if (viewport) stepNote.viewport = viewport;
  storyboardStep.notes = [...(storyboardStep.notes ?? []), stepNote];
  storyboard.updated_at = new Date().toISOString();
  writeJsonFile(join(storyboardPath, STEPS_FILE_NAME), storyboard);
  return { storyboard, step: storyboardStep, note: stepNote };
}

// Removes every note of the storyboard, so a new review replaces the last one. Returns how many went.
export function clearStepNotes(storyboardPath) {
  const storyboard = readStoryboard(storyboardPath);
  if (!storyboard?.steps) return 0;
  let removedCount = 0;
  for (const storyboardStep of storyboard.steps) {
    removedCount += storyboardStep.notes?.length ?? 0;
    delete storyboardStep.notes;
  }
  storyboard.updated_at = new Date().toISOString();
  writeJsonFile(join(storyboardPath, STEPS_FILE_NAME), storyboard);
  return removedCount;
}

export function storyboardHasNotes(storyboard) {
  return storyboard.steps.some((storyboardStep) => storyboardStep.notes?.length);
}

// 'new' when a step has only after-captures in a storyboard that has before-captures, 'removed' when
// it has only before-captures, null otherwise.
export function stepChange(storyboardStep, storyboardHasBefore) {
  if (!storyboardHasBefore || !storyboardStep.captures.length) return null;
  const capturedVariants = new Set(storyboardStep.captures.map((stepCapture) => stepCapture.variant));
  if (!capturedVariants.has('before')) return 'new';
  if (!capturedVariants.has('after')) return 'removed';
  return null;
}

export function storyboardHasBefore(storyboard) {
  return storyboard.steps.some((storyboardStep) => storyboardStep.captures.some((stepCapture) => stepCapture.variant === 'before'));
}

export function readImageBytes(storyboardPath, imageRelativePath) {
  return readFileSync(join(storyboardPath, imageRelativePath));
}

function isTrackedByGit(filePath) {
  return tryGit(dirname(filePath), ['ls-files', '--error-unmatch', '--', basename(filePath)]) !== null;
}

// Deletes the screenshots `add` copied from, when they are still the same file (size and mtime), an
// image, outside the storyboard and not tracked by git: the residue a closed change leaves around the
// repo. The storyboard itself is kept. Returns { deleted, kept: [{ path, reason }] }.
export function cleanResidualScreenshots(storyboardPath) {
  const storyboard = readStoryboard(storyboardPath);
  const cleanResult = { deleted: [], kept: [] };
  if (!storyboard) return cleanResult;
  const storyboardPrefix = resolve(storyboardPath) + sep;
  // Screenshots and the agent's own previews of evidence files; never the evidence files themselves.
  const agentImages = storyboard.steps.flatMap((storyboardStep) => [
    ...storyboardStep.captures,
    ...(storyboardStep.files ?? []).map((evidenceFile) => evidenceFile.preview_image).filter(Boolean),
  ]);
  for (const stepCapture of agentImages) {
    const recordedSource = stepCapture.source;
    if (!recordedSource) continue;
    const sourcePath = recordedSource.path;
    const keepReason = !existsSync(sourcePath) ? null
      : sourcePath.startsWith(storyboardPrefix) ? 'inside the storyboard'
        : !IMAGE_EXTENSIONS.includes(extname(sourcePath).toLowerCase()) ? 'not an image'
          : (() => {
            const currentStats = statSync(sourcePath);
            if (!currentStats.isFile() || currentStats.size !== recordedSource.size || currentStats.mtimeMs !== recordedSource.mtime_ms) return 'changed since it was added';
            return isTrackedByGit(sourcePath) ? 'tracked by git' : null;
          })();
    if (keepReason) {
      cleanResult.kept.push({ path: sourcePath, reason: keepReason });
      continue;
    }
    if (existsSync(sourcePath)) {
      rmSync(sourcePath, { force: true });
      cleanResult.deleted.push(sourcePath);
    }
    delete stepCapture.source;
  }
  writeJsonFile(join(storyboardPath, STEPS_FILE_NAME), storyboard);
  return cleanResult;
}
