import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readRepoFile = (relativePath) => readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');

test('the end-of-phase review offers a guardrail for a real finding that could come back elsewhere [guardrail-ratchet:S4]', () => {
  assert.match(readRepoFile('skills/sizing-design-before-code/SKILL.md'), /A real one that is a way of writing\s+code that could come back elsewhere gets one line in your report offering a guardrail at the lowest\s+rung that can check it \(the language or a linter\/test, an ai1 rule with \/ai1:danger-write-rule, or a\s+CLAUDE\.md line\)/);
});

test('the debug skill ends a fix whose cause could come back with one guardrail line naming the rung [guardrail-ratchet:S4]', () => {
  assert.match(readRepoFile('skills/verify-debug-systematically/SKILL.md'), /could come back elsewhere[\s\S]*end the report with one line offering a\s+guardrail[\s\S]*lowest rung[\s\S]*linter\/test, an ai1 rule \(\/ai1:danger-write-rule\), or a CLAUDE\.md line\. Write nothing without a yes\./);
});

test('the rule-writing skill carries the ladder, starts rules as ask, and wires the commit check', () => {
  const skillText = readRepoFile('skills/danger-write-rule/SKILL.md');
  assert.match(skillText, /## 1\. Pick the rung: the lowest mechanism that can check it/);
  assert.match(skillText, /start new rules as `ask` and move them to `deny` once they have shown no false\s+positives/);
  assert.match(skillText, /`ai1 rules install-hook`/);
});
