import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readSkill = (skillName) => readFileSync(join(REPO_ROOT, 'skills', skillName, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');

test('verify-preflight-audit: one fresh read-only auditor with pointers returns a verdict, findings with evidence and what it could not check [preflight-audit:S4]', () => {
  const skillText = readSkill('verify-preflight-audit');
  assert.match(skillText, /never what you think of it/);
  assert.match(skillText, /same model as you, never a\s+cheaper one/);
  assert.match(skillText, /Read-only: no file writes, no state-changing or paid calls/);
  assert.match(skillText, /`Verdict: ready \| ready with fixes \| not ready`/);
  assert.match(skillText, /each with its evidence \(file:line, command and output, query and\s+result\)/);
  assert.match(skillText, /what you could not check and why/);
  assert.match(skillText, /names the report path `<slug>\/preflight-<step number>\.md`/);
  assert.match(skillText, /quotes the step's first line exactly/);
  assert.match(skillText, /## Auditor\n<the auditor's answer, verbatim>/);
});

test('sizing-design-before-code: marks costly or irreversible steps (consent) (preflight) and audits them before the consent stop [preflight-audit:S5]', () => {
  const skillText = readSkill('sizing-design-before-code');
  assert.match(skillText, /Mark `\(consent\) \(preflight\)`, on the\s+step's first line, a step that spends money on a paid service/);
  assert.match(skillText, /production data, a migration or bulk\s+write, a reindex, a deploy that changes a public\s+contract/);
  assert.match(skillText, /Before stopping at a `\(preflight\)` step, run `\/ai1:verify-preflight-audit`/);
});
