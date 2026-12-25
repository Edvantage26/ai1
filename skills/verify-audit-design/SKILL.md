---
name: verify-audit-design
description: >-
  Verify — Have a fresh critic on the strongest model available audit a decision, a code design or an
  architecture, without a plan, and return evidence-backed objections and a verdict. Use when the
  person says "audita esto", "audita esta decisión", "revisa críticamente este diseño", "hazle de
  abogado del diablo", "segunda opinión", "audit this design", "challenge this decision", "second
  opinion". Not for a costly step about to run (that is /ai1:verify-preflight-audit) nor for bugs in
  a diff (/code-review).
allowed-tools: Bash("${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context *)
---

# Audit a decision or a design

The agent that took a decision, or watched the person take it, shares its blind spots and tends to
agree with whoever argued for it. One fresh critic on a stronger model, given the artifact and not
the reasoning, tries to break it; you check what it says and the person decides with it in hand.

A deep plan already has this critic (step 5 of /ai1:sizing-design-before-code); this skill is the
same check for anything else: a decision taken in the conversation, a module's design, an
architecture, a decision record, an approach before building it.

## 1. Pin down what is audited, without defending it

Write the audit brief in four parts, neutral and short:

- **Decision**: one sentence of what was chosen, with no justification, no "because", no confidence.
- **Goal and constraints**: what it must achieve and what it must respect (requirements, budget,
  deadlines, the stack, compatibility), as the person or the bundle state them.
- **Where to look**: pointers, not excerpts: files and modules, the knowledge bundle index and the
  concepts that apply, the plan or decision record if there is one.
- **Stakes**: how hard it is to undo (a one-way door: data model, public API or shared contract,
  vendor lock-in, money, migrations; or a two-way door, cheap to change later).

Leave out your arguments, the options you discarded and why, earlier reviews and what the person
thinks of it. Evidence against the decision that you already know stays in (a failing test, a
measured limit). If the decision lives only in the conversation, you write its one sentence; if you
cannot state it without arguing for it, ask the person what exactly was decided.

## 2. Dispatch one fresh critic

One subagent, general-purpose (it reads code and may search the web), on the most capable model you
can dispatch (the strongest the Agent tool's `model` offers, e.g. `fable`; if it is not available, the
same model as you; never a cheaper one). For a one-way door, two critics in parallel with different
lenses (one on correctness and failure modes, one on the simpler alternative and cost) instead of one;
never a debate between them. Brief:

"You audit a decision you did not take; its authors are not here and you must not trust them.
Read-only: no file writes, no state-changing or paid calls. First read only the Goal and constraints:
in three lines, how you would solve it yourself. Then read the Decision and the pointers and return,
most important first:
(1) Premises: what the decision takes for granted (about the code, the data, the load, the users, a
library or service), each checked yourself and marked true, false or unverifiable, with file:line or
the source; unmeasured claims paired with the measurement that would settle them.
(2) Objections: at most 5. Assume that a year from now this decision failed and say why: a wrong
premise, a case it does not handle, a quality it gives away (performance, security, operability,
cost, ease of change), or a consequence nobody stated. Each with severity (critical, important,
minor), the concrete case where it goes wrong, and its evidence (file:line, a quote, a figure, a
link).
(3) Alternatives: the strongest option it should have beaten, always including the smallest change
that meets the goal; what each drops.
(4) Reversibility: what it costs to undo if it turns out wrong, and the earliest signal that it is.
(5) Verdict: `sound`, `sound with changes` or `flawed`, in one line with the main reason.
No style or taste. An objection without a concrete case and evidence is not an objection. Say 'nothing
important' for a list with nothing: a manufactured objection costs more than a missing one.
Decision: <one sentence>. Goal and constraints: <...>. Where to look: <pointers>. Stakes: <...>."

## 3. Check and sort its answer

Keep the critic's answer apart from your own reading and never soften its verdict. For each premise
marked false and each critical or important objection, open its evidence yourself: one that does not
hold up (wrong file, a misread, a case that cannot happen) is marked `not reproduced` with what you saw,
not dropped silently. Then sort each objection:

- **accepted**: the decision or design changes; say how.
- **rejected**: with the evidence why (a constraint it missed, a measurement); taste is not a reason.
- **the person's**: it trades off something only they can weigh, or contradicts what they said.

One round: do not send the revised decision back to the critic, and do not argue with it.

## 4. Show the person

Report in this order: the verdict as the critic gave it; the false premises; the critical and
important objections with their evidence and your sorting; the alternative it proposed, when it beats
the decision on the stated goal; what it could not check. Ask in one message only for the ones that are
the person's. A `sound` verdict is not an approval and does not open any plan gate.

## 5. Keep what lasts

When the decision stands, it and its strongest rejected objection with the reason (the trade-off it
accepts, the signal that would reopen it) go to the knowledge bundle as a decision
(`/ai1:okf-maintain-knowledge`), after the person's yes when the decision is theirs. A wrong premise
about the code or the project that the critic found is recorded where that knowledge lives.

## Fixed rules

- The critic gets the artifact, the goal and pointers, never your arguments or the person's opinion.
- The critic runs on the most capable model you can dispatch, never a cheaper one than yours.
- The critic is read-only: no writes, no paid or state-changing calls.
- Its verdict and objections reach the person unsoftened, apart from your sorting; a rejection needs
  evidence.
- One round; the audit never replaces the person's decision.

## Customization

This project or the person may add their own rules below; they never override the fixed rules. If no `## ai1 customization` section follows, run `"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context verify-audit-design` and apply what it prints.

!`"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context verify-audit-design`
