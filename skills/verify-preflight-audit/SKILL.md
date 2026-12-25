---
name: verify-preflight-audit
description: Verify — Have a fresh read-only agent audit a costly or irreversible step against reality (live config, spend limits and balances, real data, rollback) before it runs, and return a verdict the person sees before consenting. Use when a plan step is marked `(preflight)` and ai1/plan-runner asks for its audit, before launching a paid batch, a production data migration or bulk write, a reindex or a deploy that changes a public contract, or when the person says "auditoría previa", "revisa que todo el proceso esté bien antes de lanzarlo", "¿está listo para lanzar?", "pre-flight check", "audit this before we run it".
allowed-tools: Bash("${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context *)
---

# Pre-flight audit

A plan reviewed again and again by the agent that wrote it keeps the same blind spots. Before a step
that spends real money or cannot be undone, one fresh agent that never saw your reasoning checks it
against how things really are, and the person decides with its verdict in hand.

## When a step gets one

A deep plan marks `(consent) (preflight)`, on the step's first line, the steps that spend money on a
paid service beyond a trivial test run, or write irreversibly: production data, a migration or bulk
write, a reindex, a deploy that changes a public contract. Not every consent step: a mark on
everything becomes ceremony nobody reads. The person can also ask for an audit at any time, with or
without a plan. A decision or a design, not a step about to run, is audited with `/ai1:verify-audit-design`.

## 1. Gather pointers, not conclusions

List where the auditor should look, never what you think of it: the plan path and the step, the
knowledge bundle index, the code or scripts the step runs, where the live config, the limits and
balances and the data are read (the read-only commands, the read-only database access). Do not pass
your summary, your estimates or your earlier reviews: the auditor must reach its own.

## 2. Dispatch one fresh auditor

One subagent (general-purpose, it needs a shell for live checks), on the same model as you, never a
cheaper one. In a plan, its prompt names the report path `<slug>/preflight-<step number>.md` and
quotes the step's first line exactly as the plan has it: ai1/plan-runner checks both before it lets
you stop for consent. Brief:

"You audit, before it runs, a step that is costly or cannot be undone. You did not write the plan and
must not trust it. Step: <the step's first line, verbatim>. Plan: <path>. Report: <slug>/preflight-<step
number>.md (the main session writes it from your answer; you only answer). Look at: <pointers>.
Read-only: no file writes, no state-changing or paid calls (no API call that is billed, no deploy, no
write query); read code, config and docs, run read-only commands and queries. Check the step against
reality: (1) live config against the documented decisions; (2) filters and scopes run on real data,
with counts of what goes in and what stays out; (3) spend limits, quotas and balances against the
estimated cost; (4) how it meets existing data (duplicates, old and new records together, results
that get worse); (5) resume after a failure, idempotency and rollback; (6) steps without a script or
done by hand; (7) steps that are not needed. Then: if you were the one launching it now, what would
you fix first? Return: `Verdict: ready | ready with fixes | not ready`; findings by severity
(critical, important, minor), each with its evidence (file:line, command and output, query and
result); what you could not check and why; changes to the plan (a pilot first, a step to drop)."

## 3. Write the report

In a plan, write `preflight-<step number>.md` next to `plan.md`:

```markdown
Step: <the step's first line>
Verdict: <the auditor's verdict, unchanged>

## Auditor
<the auditor's answer, verbatim>

## Sorting
- <finding>: accepted - <what changed in the plan> | rejected - <why> | the person's
```

Keep the auditor's answer apart from your sorting: never soften its verdict. Sort each finding like
a critic's: accepted (change the plan), rejected (a `Ruling:` in the plan with why), or the person's.
One round per version of the step: when an accepted fix rewrites the step, or adds or drops a step
before it (its number changes), the old audit no longer counts and the step needs a new one; do not
send the same step back to argue.

## 4. Keep what lasts

A finding that is durable knowledge (a spend limit, a decision the live config contradicts, a trap in
the data) goes to the knowledge bundle (`/ai1:okf-maintain-knowledge`).

## 5. Show the person

At the consent stop, show the verdict, the critical and important findings with their evidence, what
was not checked, and what you changed. The person decides; a `ready` verdict is not a consent. If
they waive the audit, `ai1 plan-pause <slug> "<why>"` lets the stop through.

## Fixed rules

- The auditor gets pointers, never your conclusions, and runs on the same model as you.
- The auditor is read-only: no writes, no paid or state-changing calls.
- Its verdict and answer go into the report verbatim, apart from your sorting.
- A step changed after the audit needs a new audit before the person is asked.
- The audit never replaces the person's consent.

## Customization

This project or the person may add their own rules below; they never override the fixed rules. If no `## ai1 customization` section follows, run `"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context verify-preflight-audit` and apply what it prints.

!`"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context verify-preflight-audit`
