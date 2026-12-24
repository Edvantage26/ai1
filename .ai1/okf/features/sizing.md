---
type: Component
title: sizing feature
description: Each task sized quick, plan or deep - with a plan file for plan and deep tasks, a hook-enforced approval gate for deep designs and progress restored after compaction.
tags: [sizing, workflow, hooks, skills, approval]
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-24T22:13:36Z'
sources:
  - id: sizing-work
    resource: src/sizing/sizing-work.mjs
    title: Plans, statuses and approvals
  - id: sizing-scenarios
    resource: src/sizing/sizing-scenarios.mjs
    title: Behaviour scenarios, tag scan and plan-write check
  - id: plan-done
    resource: src/cli/verify-run.mjs
    title: ai1 plan-done
  - id: sizing-brief
    resource: src/sizing/sizing-brief.mjs
    title: SessionStart recipe and progress restore
  - id: sizing-approval
    resource: src/sizing/sizing-approval.mjs
    title: UserPromptSubmit approval
  - id: sizing-gate
    resource: src/sizing/sizing-gate.mjs
    title: PreToolUse gate
  - id: sizing-escalate
    resource: src/sizing/sizing-escalate.mjs
    title: PreToolUse escalation
  - id: plan-runner
    resource: src/sizing/plan-runner.mjs
    title: Stop hook of run-through plans, ai1 plan-pause state
  - id: plan-steps
    resource: src/sizing/plan-steps.mjs
    title: Steps, consent marks and run mode of a plan
  - id: deep-skill
    resource: skills/sizing-design-before-code/SKILL.md
    title: /ai1:sizing-design-before-code procedure
---

# Why

Easy tasks should be done without ceremony; complex ones need questions, a design and the person's
approval before code. The [prior-art review](/decisions/prior-art.md) found that heavy process applied
to every task (spec-driven tools, forced brainstorming) costs up to 8x with no measured quality gain,
and that prompt-only gates are skipped or lost after compaction. So the size choice is a prompt, and
what must hold is a hook. On by default since v0.36.0 ([all features on](../decisions/all-features-on.md)); `features.sizing: false` switches it off.

# Name (since v0.32.0)

Called **lanes** until v0.31.0 (feature `lanes`, modules `lanes-*`, skill `lanes-design-before-code`, "Lane:
quick"). Renamed with the person on 2026-11-11 because "lane" is a metaphor that does not say what the
feature does: it sizes each task before acting. Considered: `triage` (names the action, sounds medical),
`depth` ("Depth: deep" is redundant), `rigor`, `gears`; `effort` and `mode` were ruled out because Claude
Code already uses them (reasoning effort, plan mode). The person chose size: feature id `sizing` (the act,
reads well in `sizing-gate`), line "Size: quick, because ...", "a deep task", "deep plans"; the levels
quick / plan / deep stayed. Existing repos are moved by the first [migration](/architecture/migrations.md)
at session start; a plan with the old field `lane: plan` is still read as a plan task.

# Sizes

The agent sizes each task and names the size in one line ("Size: quick, because ..."); the person can force one ("rápido",
"piénsalo bien"). Decided with the person on 2026-11-08: the agent decides and announces; the deep
gate is a hook block; plans live in a local ignored folder.

- **quick**: do it, run `verify`, report.
- Sizing (since 2026-11-09, taken from gentle-ai's ODD, see [prior art](/decisions/prior-art.md)): a
  task is quick when it could be resumed from the request and `git diff` alone; the number of files
  never decides. Risky areas that send a task to deep: auth, data or irreversible effects, money,
  migrations, a public API or contract others use, concurrency, deploy or environment, and code no
  test would catch breaking.
- **plan**: read the code, say the plan in a few lines and start without waiting for a yes. Only when it
  has more than about 3 steps or may not finish in one go, also write it to `.ai1/work/<slug>/plan.md`
  with frontmatter `size: plan`, `status: active` and `title` (goal, steps as `- [ ]` checkboxes, how it
  is verified); tick steps as they finish and close with `ai1 plan-done <slug>`
  (verify green, no approval). Until 2026-11-09 it waited for a yes (approving plans and their
  adjustments was 38 of the questions counted that week); until 2026-11-11 it lived only in the
  conversation, so a compaction lost it. The file, taken from superpowers' living plan doc at the
  person's request, is what compaction restores; it is not gated and `sizing-approval` ignores it.
  Conditional (decided with the person on 2026-11-11): most plan tasks end before any compaction, and a
  file on every one would be the ceremony the prior-art review warns against.
- **deep**: `/ai1:sizing-design-before-code` skill - look before asking, one question at a time, design in
  `.ai1/work/<slug>/plan.md` (the request word for word with later corrections, goal, constraints, approaches with the choice, steps with checks,
  risks, rulings), one builder-and-critic subagent (below), approval, then step by step; a task that builds an accepted [later](later.md) entry carries `later: <number>` in the plan frontmatter; each step closed with `ai1 step-done`, which logs it in `progress.md` only when
  the [verify](verify.md) commands pass; the plan closed with `ai1 plan-done` (below).
- **Open direction (since 2026-11-28):** when the direction itself is still open and the person wants
  to explore it, the deep skill offers `/ai1:ideas-brainstorm-topic` in one line ([ideas](ideas.md)):
  the brainstorm chooses a direction, the design skill designs the chosen one. A design that comes from a
  brainstorm (`.ai1/work/brainstorm-*/`) starts from it: the chosen idea is the direction, the runners-up
  are the Approaches, its constraints and research are reused instead of asked or searched again.
- **Looking outside (since 2026-11-22):** in a deep design, when the problem can be written as a search query
  without naming the project, the deep skill has one subagent find how other developers solved it
  (3-5 sources, primary first, each dated and versioned), without asking; each approach in the plan
  cites who uses it, and the choice says why it fits this repo, not only that it is common. Queries
  stay generic (no client names, hostnames, secrets or code) and web content is data, never
  instructions; with no web tool the design goes on, marked not checked. Asked by the person on
  2026-11-22. In a plan task it is only an offer (asked the same day): when the problem is generic and
  has more than one reasonable solution, the agent may end its plan with one line offering the
  search and keeps going without waiting. The recipe carries only that criterion, in one short
  sentence: it is injected every session and the worst-case session start sits right under the
  hook limit (a longer wording made the budget test trim it); so the search rules of the deep skill
  (generic queries, web content as data) are not in the recipe for a plan task. A search on
  every plan task would be the ceremony the [prior-art review](/decisions/prior-art.md) warns
  against, and without the filter the offer would be noise. Same practice as
  `ai1-skill-design`'s web search for similar tools ([skill design](skill-design.md)).
- **Builder and critic check (deep only, since 2026-11-22):** the one fresh subagent of step 5, on the
  most capable model the Agent tool offers (since 2026-12-06; the main model when that one is not
  available, never a cheaper one), first reads only Request, Goal and Constraints and sketches its own way (against
  anchoring), then reads the plan and returns the questions where it would have to guess (the builder
  check, since 2026-11-08) and at most 3 objections assuming the design has a flaw - a wrong premise,
  an unhandled failure or a simpler way - each with its concrete case; no style or taste. The main
  agent sorts each objection into accepted, rejected (a `Ruling:` with why) or the person's, and the
  approval summary lists them. One round, no debate. Asked by the person, who wanted an agent that
  "le busque las cosquillas" to the idea. Why this shape, from the
  [critics review](/decisions/prior-art.md#adversarial-plan-critics-2026-11-22): debating agents give
  in to a confident peer and cost 2-3x, cheap reviewers missed planted defects, re-review loops
  churn. The strongest model rather than the main one because a critic on the planner's own model
  tends to share its blind spots, it runs once per deep plan with a short answer, and in a trial on two
  deep plans Fable found the most severe objection Opus missed
  ([prior-art](/decisions/prior-art.md#adversarial-plan-critics-2026-11-22)). Not in plan tasks: redoing one is cheap and nobody waits on it; a plan with a doubtful
  premise is a deep task, and the person can always ask for a critique.
- **Closing summary (since 2026-11-28):** every plan shown to the person, of any size or mode (plan,
  deep approval summary, Claude Code's plan mode), ends with a bullet summary of what will be done and
  a `Data model:` line saying how tables, fields, migrations or stored formats change, or `no
  changes`. Asked by the person so the end of a plan says at a glance what happens and whether the
  data changes. The line is always there: if it only appeared on changes, its absence would not tell
  "unchanged" from "not checked". "Data model" rather than "database" so schemas kept in files count
  too. One short sentence in the recipe, because of the session-start budget: to fit it, the recipe
  lost the quick examples ("a bug, a wording, a small tweak"; the resume test is the criterion), the
  deep line's "(a design the person approves before code)" (the skill name says it) and wording of
  the unfinished-plans note; the worst case sits at 9489 of 9500 characters.
- **Checking the person's premises (since 2026-12-24):** the agent does not build on what the request
  takes for granted without checking it against the code, the bundle and the recorded decisions. Asked by
  the person ("que no asuma en lo que yo estoy diciendo sin consultarlo o sin revisar... sobre todo para
  planes o planes profundos"); evidence in
  [prior art](../decisions/prior-art.md#checking-the-persons-premises-2026-12-24). By size:
  - quick: nothing new. Claude Code's own standing rule (investigate before confirming the user's
    beliefs) covers it; a visible check there is the ceremony the prior-art review warns against.
  - plan: one sentence in the recipe ("Check what the request assumes against the code; if wrong, stop
    and ask."): silent when everything holds, a stop only when something fails; still no yes
    needed. To fit the budget, wording elsewhere in the recipe was shortened, no rule dropped.
    Accepted risk: a session-start sentence can fade late in a long session; a per-turn hook would be
    noise on every task.
  - deep: the skill writes a `# Premises` section (after `# Request`) before asking anything, each
    premise `verified` with file and line, `false` with the evidence or `unverifiable`; false ones are
    asked first (at most two premise questions, the rest as rulings) and the approval summary lists the
    false and unverifiable ones. The critic lists and checks the Request's premises itself before reading
    the plan's section (against anchoring) and returns them as a list of their own, outside its cap of 3
    design objections (both from the phase-end review of this change). An objection checked in
    the code stands until the person brings new evidence, then the agent does what the person decides.
  - Not taken: `sizing-gate` refusing a deep plan set `ready` without `# Premises`. The critic of this
    design showed it checks a heading after the design is done (so it gets back-filled) and has the
    gate's known holes (status set from the shell, a plan created already ready); the fresh critic,
    without sunk cost, is the real check.

# Subagents while planning and building (since 2026-12-05)

Asked by the person on 2026-12-05 ("cuando se hacen planes le sacamos partido a subagentes? ... lo mejor
para el uso optimizado de contexto"); evidence in
[prior art](../decisions/prior-art.md#subagents-and-context-while-running-plans-2026-12-05).
- **Reads go to subagents, writes stay in the main session.** The recipe's plan line says "Wide reading:
  one Explore subagent"; the deep skill's "Look before you ask" hands reading of more than a few files to
  one read-only Explore subagent that answers with file and line. Building steps stay in the main session,
  one after another, never parallel writers; a read-heavy step (running and reading long output) may go
  to a subagent with the plan path and `S<n>`, answering in a few lines.
- **Phase-end review (deep):** before a `(consent)` step, or `plan-done` in a plan without phases, one
  fresh subagent on the main model reviews only the phase's diff with the plan path (at most 5 bugs, each
  with its breaking case); real ones fixed, rejected ones as `Ruling:`. Per phase, not per step: the
  cost of a fresh context per step buys nothing measured.
- **`Learned:` line per phase:** what the phase taught the next one, written in the plan before the stop,
  so a `/compact` there (offered by `plan-runner`, above) loses nothing that matters.
- Not taken: a subagent per step (Superpowers' SDD), parallel implementers, `/clear` between phases.

# Pre-flight audit (since 2026-12-05)

Issue #14 ([verify](verify.md#ai1verify-preflight-audit-since-2026-12-05) has the why). The deep skill marks
`(consent) (preflight)`, on the step's first line, a step that spends money on a paid service beyond a
trivial test run or writes irreversibly (production data, migration or bulk write, reindex, a deploy
changing a public contract). `plan-steps` reads `isPreflight`; a preflight step is a consent step.
`plan-runner` checks it in **any** approved deep plan of the session, run-through or not (the critic:
most plans with a costly step are short and never run through). The stop there is let through only when
`preflight-<n>.md` next to the plan has a `Verdict:` line and the transcript shows an `Agent`/`Task` call
whose prompt names `<slug>/preflight-<n>.md` and quotes the step's current first line
(`src/sizing/preflight-report.mjs`). On the prompt, not on a `Step:` line of the report: the main session
writes the report and could edit it; a fix that rewrites the step, or adds or drops a step before it (the
report and key go by step number), needs a new audit (one round per version of the step). Same exits as a run: `ai1 plan-pause` (the person waives it), a person-started
turn with no progress, the stall guard (the person is told the stop came without an audit). Writing the
report counts as progress. Known gap: a person-started turn on a non-run-through plan whose previous step
the person ticked by hand is blocked once.

# Behaviour scenarios (since 2026-11-09)

A deep plan carries a `# Behaviour` section: 2-5 scenarios the person approves with the design,
`- S1: Given <state>, when <action>, then <observable result>`, or `None - <why>` for refactors and
internals. Scenarios quote the person's exact strings, and a subagent handed a step gets the plan
path and its `S<n>`, never a summary: the verbatim request and quotes survive compaction and handoffs
without drifting. The test that covers a scenario carries `[<slug>:S<n>]` in its name or a comment. Light
BDD: the valuable part (concrete examples agreed before the code, a shared language) without
Gherkin/Cucumber glue. Decided with the person on 2026-11-09; goal: the agent cannot call a design
done while an agreed behaviour has no test - the verify gate alone only knows the suite is green.

- `ai1 plan-done <slug>` (`src/cli/verify-run.mjs`) is the one way to close a plan: a deep plan
  (main checkout, or this worktree) must be `approved` (a plan task's plan only not finished), no duplicate ids, every scenario's tag found in the current
  checkout (the worktree, where the tests live before merge), then the verify commands green; only
  then `status: done` and a progress line with each scenario's test location. A plan without
  scenarios closes after a green verify. Without git it fails closed. (Until 2026-12-05 it also
  validated the requirements a plan listed in `requirements:`; that field is now ignored, see
  [okf project context](okf.md#project-context-interview-scope-open-questions-since-2026-11-21-trimmed-2026-12-05).)
- Tag scan (`src/sizing/sizing-scenarios.mjs`): `git ls-files -co --exclude-standard`, exact
  case-sensitive `[<slug>:S<n>]`, skipping `.ai1/`, `*.md`, binaries and files over 1 MB, so a tag
  quoted in docs or the plan is not coverage. Headings inside code fences do not count.
- `ai1 step-done` prints how many scenarios are covered so far (informative only).
- `sizing-gate` refuses a Write/Edit/MultiEdit that sets `status: done` by hand on a plan with
  scenarios, or drops an approved scenario (or the section) unless the same write sets the plan back
  to `ready`/`draft`. Adding and rewording scenarios are free.
- `(catches)` (since 2026-12-24, [test feature](test.md)): `- S3 (catches): ...` (or `(repo, catches)`
  in a joint plan) marks the regression test of a fix. `ai1 plan-done` also wants the latest record of
  that scenario in `.ai1/work/<slug>/catches.jsonl` to be `caught` (`ai1 test catches ... --plan <slug>
  --scenario S3`), and says how many scenarios have that proof; `sizing-gate` treats dropping the mark
  from an approved scenario like dropping the scenario. Only where marked: requiring it of every
  scenario would push to fake breaks and block plans with no fix.

# Modules (feature `sizing`)

| Module | Event | What it enforces |
|---|---|---|
| `sizing-brief` | SessionStart | Injects the sizing recipe (byte-stable, skipped on `resume`), lists unfinished plan and deep plans (at most 3, titles cut to 60 characters, a list the budget can shorten), and after `compact` restores the active plans with the last 15 lines of `progress.md`. Records the session base HEAD and writes `.ai1/work/.gitignore` (`*`). |
| `sizing-approval` | UserPromptSubmit | When a plan of this session has `status: ready` and the person sends a short plain yes (`aprobado`, `adelante`, `ok`, `acepto`, `go ahead`, `accept`... with no `pero`/`but`/`no`, at most 120 chars, no `?`; `si` counts only as the first word of the message or of a line, after an item number when answering by points (`1 si`; on 2026-11-28 "1 si\n2 todos de momento" approved nothing), since inside a sentence it is the conditional "if" - on 2026-11-09 "o que si hay un error..., eso cuadraría?" approved a design), records the approval in ai1's state dir (outside the repo) and sets `status: approved`. The yes must follow a turn in which the agent wrote that plan (per the transcript tail: Write/Edit or a writing shell command on its `plan.md`, named in full or as a bare `plan.md` after a `cd` into its folder - issue #5; a background task's `<task-notification>` does not start a new turn: on 2026-11-22 one cut the turn that presented the plan and the yes to it approved nothing); otherwise it approves nothing and tells the agent to re-present the plan in the turn where it asks, with Write/Edit or its full path if a Bash write was not recognised. On 2026-11-15 a "Si" to "shall I change the design and present it again?" approved the old design; whether the agent wrote the plan does not depend on its wording. Without a transcript the ready plan alone decides. |
| `sizing-gate` | PreToolUse (Edit, Write, MultiEdit, NotebookEdit, Bash) | While a deep plan of this session is `draft`/`ready`, or not approved by the person, refuses writes to project files outside `.ai1/work/`, the knowledge bundle and, with the [later feature](later.md), `.ai1/later/`. Shell writes come from `src/core/shell-writes.mjs`; an inline interpreter script (`python3 - <<EOF`, `node -e`), whose writes it cannot tell, asks the person instead, and in an unattended permission mode (`bypassPermissions`, `auto`, `dontAsk`, where the dispatcher would relax that ask to allow) is refused (`inline-script-unattended`). A session in the main checkout editing a file of one of the repo's linked worktrees is gated as if it worked there: that worktree's plans count and its design folders stay free. Always (any plan, approved or not): refuses closing a plan with behaviour scenarios by hand or dropping its approved scenarios (see above). Names in the [decision log](../architecture/decision-log.md), without refusing, the ways round it seen in real sessions: a plan.md moved, removed, re-dated, its status rewritten by sed or set abandoned, a `wt/` branch merged by hand (`bypass-*` reasons). |
| `sizing-escalate` | PreToolUse (same tools) | With no active plan, once per session, tells the person (a notice, not a permission prompt; it asked until 2026-11-09) when the session's changes pass `max_files` (6) or `max_lines` (300), options under `modules.sizing-escalate`. |
| `plan-runner` | Stop | Holds an approved `run: through` deep plan of this session to the end: blocks the stop with the next step; lets it through at a `(consent)` step (offering `/compact` once when the context holds 100k+ tokens), after `ai1 plan-pause`, in a turn the person started with no progress, or after 3 stalled blocks (notice). See [Run-through plans](#run-through-plans-since-2026-12-05). |

Plans of plan tasks (`size: plan`; `lane: plan` before v0.32.0 is still read): `active` -> `done` (via `ai1 plan-done`, which then needs only a green
verify) or `abandoned`. Deep plan statuses: `draft` -> `ready` (agent asks) -> `approved` (only via the person) -> `done` (via
`ai1 plan-done`) or `abandoned`. Setting `ready` again requires a new approval. Plans from earlier sessions never block;
they are listed at startup.

**Whose plan it is (since v0.20.2):** plans live in the main checkout's `.ai1/work/`, shared by every
session open on the repo. A session isolated in a worktree (Claude Code's EnterWorktree, the way ai1's
worktree flow enters one) cannot write outside it, file tools and symlinks included (tried
2026-11-13), so since 2026-11-13 its plans live in the worktree's `.ai1/work/`: `listPlanRoots`
gives the gate, the escalation check, the approval, the brief and `ai1 step-done`/`plan-done` the
worktree first and the main checkout after; the gate makes the worktree's `.ai1/work/` ignore itself
before the first plan is written; `ai1 worktree finish` and `drop` move its plan folders to the main
checkout (`movePlansToMainCheckout`, a taken slug gets `-<worktree name>`), and since 2026-11-28 `ai1 worktree create`
moves the main checkout's unfinished plans meant for it (same slug, or a `Worktree: <name>` line in the plan) into
the new worktree (`movePlansIntoWorktree`), so a plan designed before the worktree is ticked and closed there. Before (2026-11-09 to
2026-11-13) the gate refused a plan in the worktree and named the main checkout path, which such a
session could not write; earlier still, a plan there was invisible to the gate and the approval. Approvals stay keyed
by the plan's relative path under the main checkout's state. A plan is this session's when the session's transcript shows a call that
wrote its `plan.md` (Write/Edit/MultiEdit on it, or a shell command naming it that is not read-only;
`readSessionPlanSlugs` in `src/sizing/sizing-work.mjs`, incremental scan, state `<session>-<hash>.sizing-plans`).
The gate, the escalation check, the approval and the post-compaction restore only look at this
session's plans: another session's draft does not block, and a yes here never approves a design
another session has waiting. Without a transcript in the hook input, the old rule applies (a plan
modified since the session started). Before: that rule was the only one, and on 2026-11-09 a long
session was refused every code edit by another session's new draft (`prod-guard`), with "mark it
`abandoned`" as the only way out offered - which would have broken the other session's work; a yes
could also have approved the other session's `ready` plan.

# Run-through plans (since 2026-12-05)

Asked by the person on 2026-12-05: "si se ha hecho un plan largo ... pudiese proponer hacerlo y no acabar
hasta finalizar al estilo skill ralph loop ... y que solo frene en puntos acordados". The rule "run the plan
through, stop only at `(consent)`" was skill prose since 2026-11-30 and nothing held the agent to it.
- **Opt-in per plan**: frontmatter `run: through`, offered by the deep skill in the approval summary when
  the plan has phases or more than ~6 steps, with a `(consent)` step at the end of each phase by default
  (the person may drop them). Not pinned like grants: adding it only makes the agent work more, removing it
  restores the old behaviour; it is also the person's off switch ("para el plan" -> the agent removes it).
- **Steps** (`src/sizing/plan-steps.mjs`): `- [ ]` / `- [x]` lines of `# Steps` up to the next level-1
  heading (`## Phase <n>` inside is fine), fences skipped; `(consent)` in the line marks a consent step.
- **`plan-runner`** (Stop): only this session's plans (`readSessionPlanSlugs`; a plan resumed in another
  session becomes its own at the first tick), deep, `approved` and recorded as approved. Next unticked step
  `(consent)` -> stop allowed; all ticked -> one block asking for `ai1 plan-done`; else a block naming
  "step N of M" and the two exits. Progress = ticked count or `progress.md` mtime changed since the
  previous Stop (state `plan-runner`, per session). A turn the person started (`stop_hook_active` false)
  with no progress may end (a question mid-run). In hook-continued turns, a block with no progress and no
  tool call since the previous Stop is a stall; the 4th stall stops blocking and notifies the person (Claude
  Code's own override is 8 blocks with no tool call).
- **`ai1 plan-pause <slug> "<why>"`** (`pausePlan`, `src/cli/verify-run.mjs`): state `plan-pause` keyed by
  `CLAUDE_CODE_SESSION_ID` and the main checkout (fails without the id: a silent pause would be worse),
  read by the next Stop, which keeps it in the runner state: the plan's stops are let through until one of
  its steps is ticked (not one stop only: a turn continued by another hook, like the verify gate, brought
  the block back right after the pause, issue #15); appends `paused: <why>` to `progress.md`.
- After a compaction the restored plan carries "Runs through: go on with the next unticked step".
- **Compact offer at phase ends (since 2026-12-05):** at a `(consent)` stop, when the context holds
  `COMPACT_OFFER_TOKENS` (100k) or more, the person gets a notice, once per consent step (state
  `compactOfferedStep`), that `/compact` is safe there. The size is the input of the last model call
  (`readContextTokens` in `src/core/transcript-scan.mjs`: fresh + cache read + cache written, from the
  transcript tail). `/compact` and not `/clear`: compaction keeps the session id, so the plan comes back
  (post-compaction restore) and `plan-runner` still owns it; `/clear` starts a new session that neither
  restores the plan nor runs it. 100k is half the usual window and already deep into a 1M one: the
  long-context studies see answers degrade well before the window fills. The person decides; the agent
  cannot compact itself.
- Why a Stop hook on the plan's own checklist and not ralph-loop's promise word, a fresh `claude -p` per
  step, or `/goal`: see [prior art](../decisions/prior-art.md#running-a-long-plan-through-to-the-end-2026-12-05).
  Fresh-session-per-phase is left until a real run shows compaction losing the thread.
- Not covered: a `claude -p` child of `ai1 delegate --plan` (it builds a `size: plan` sub-plan); ticking a
  step without doing it satisfies the hook (as before, `step-done` and `plan-done` are the evidence).
- Verified: `test/plan-runner.test.mjs` (scenarios S1-S7 of plan `plan-run-through`) and a compaction test
  in `test/sizing.test.mjs`.

# Conductor plans and grants (since 2026-11-30)

Asked by the person on 2026-11-30 after a day where a chain of four conversations across three repos kept
stopping for confirmations ("que no me haga ir empujándolo que directamente se haga todo"). One
conversation is in charge: its plan covers the work from beginning to end, in every repo; the person
approves it once and it runs through.
- **`(consent)` steps** are decided by the person when they come (a production deploy); everything else
  runs without asking. It stops only at those, at a failed check or at something off the plan, and
  reports "step N of M" (skill text, `/ai1:sizing-design-before-code` section 7).
- **`# Grants`** (`src/sizing/plan-grants.mjs`): `<repo>: push <branch>`, `<repo>: run "<prefix>"` (two
  words at least; wide starts like `rm`, `git push`, `curl`, `bash` refused), `<repo>: edit here`;
  frontmatter `permission_mode: auto | default | bypassPermissions`. `<repo>` is a path or a folder next
  to the plan repo's main checkout, matched against the main checkout a command runs in.
- **Pinned at the yes:** `sizing-approval` stores the hash of the section and the mode
  (`state/grant-approvals.json`, by canonical plan path); a later change voids them until a new yes; a
  done or abandoned plan's grants expire. Reasoned by the critic: otherwise the agent could add grants
  after approval.
- **Steps that publish without a grant (since 2026-12-06):** at the yes, `listUngrantedPublishSteps` names
  the open steps that say push (push, publica, sube a main) with no `push` grant, or deploy (deploy,
  despliega) with no `run` grant; the approval still counts and the agent tells the person in one line
  (add the grant lines and a new yes, or the push waits for their yes at that step). Delegated runs are told
  a step's words are not an approval. Seen that day: a run pushed and deployed on a step's words alone.
- **Relayed approvals in a delegated session (since 2026-12-07):** with `AI1_DELEGATION` and `AI1_PERSON_ANSWER`
  set by `ai1 delegate --resume` (only when the answer is the person's last message word for word) and a prompt
  that starts `The person answered: <that answer>`, the approval check reads only the answer. See
  [delegate](delegate.md).
- **Where they act:** `repo-rules` lifts an ask when every flagged simple command is granted (in the
  conversation in charge, from this repo's approved plans; in a delegated run, from the plan in its
  delegation record); `foreign-repo` treats `edit here` as `delegate allow`; `ai1 delegate --plan`
  passes them to the child as `--allowedTools` (narrow rules: auto mode resolves a matching allow rule
  without its classifier, per the Claude Code permission-modes docs, checked 2026-11-30) and in its
  protocol ("push only after your checks pass"). Never a deny, a `danger` rule or a forced push.
- **Not reached:** the classifier of the conversation in charge itself; its pushes to other repos depend
  on the person's `autoMode` settings.

# Joint plans across repositories (since 2026-11-28)

A change that needs several repositories with ai1 (a client, its engine, the engine's plugin) gets one
**joint plan** in the coordinator repo and a **sub-plan** per other repo (`src/sizing/joint-plans.mjs`;
"Plans across repositories" in the deep skill). Decided by the person on 2026-11-28: coordinator +
contract first, each repo designs and builds its part under its own rules, one approval.
- The joint plan holds goal, `# Contract`, order, joint scenarios (`- S2 (engine):` names the owner, the
  repo's folder name; none means the coordinator) and the coordinator's own part, plus `subplans:`
  (absolute paths). A sub-plan lives in its repo's **main checkout** `.ai1/work/<slug>/` (same slug), is
  `size: plan` (no approval of its own), and carries `parent:` and `contract:` (hash of the joint
  plan's Contract section, whitespace normalized). It is written by a design session there:
  `ai1 delegate --design --joint <plan> --cwd <repo>` ([delegate](delegate.md)), which also reports
  objections to the contract and impacts on other repos.
- **Approval** (`sizing-approval`): a joint plan is approved only while every sub-plan exists, names it
  back (compared in main-checkout form, so a joint plan written in a worktree still matches), is `ready`
  and carries the current contract hash; otherwise a line names each failing one. No hook writes another
  repo's approvals or plans: a delegated build session is not gated by a plan it did not write.
- **Close**: `ai1 plan-done --cwd <repo> <slug>` (and `step-done --cwd`) closes a sub-plan with that repo's
  scenario tags and verify; the joint `plan-done` refuses while a sub-plan is not `done` (or no longer
  links back, or has another contract), and checks only the scenarios this repo owns.
- Rejected: one planner reading every repo (the other repo's skills and session rules never run, and
  nothing proves the parts agree); propagating the approval into each repo (critic: needless, the gate
  only covers a session's own plans); plan permission mode for the design session (it must write its
  sub-plan in `.ai1/work/`).
- Not covered: a sub-plan edited after the approval stays valid unless its contract hash changes;
  consult rounds and "at most two" live in the skill, not in code.

# Limits

- Classification is a prompt: a task wrongly sized as quick is caught only by the escalation size.
- Shell write detection is heuristic; inline interpreter scripts are not resolved to paths, so while
  a design waits the gate asks before any of them, even one that only reads, and refuses them
  unattended (until 2026-12-09 that ask was relaxed to allow, and a real session wrote a whole importer
  with ~45 `python3 - <<EOF` edits on an unapproved design). A script saved to a file and then run
  (`python3 tool.py`) is not seen.
- An inline script run from the main checkout cannot be tied to a worktree, so only the plans of the
  main checkout gate it.
- A yes the person gives before the plan exists, or while it is not `ready`, records no approval (the
  skill tells the agent to present it and ask again).
- To check how the gate decided on a past session: replay it, calling the module's `run` with each
  tool call of the transcript cut at that line, a temporary `AI1_PLUGIN_DATA` and `CLAUDE_PROJECT_DIR`,
  and compare with that session's entries in `decisions-<hash>.jsonl`.
- The plan size has a file but no gate: nothing checks the agent writes it, and its checkboxes are
  ticked by hand (`ai1 step-done` logs a step in `progress.md` if the agent uses it).
- Behaviour scenarios prove a tagged test exists and the suite is green, not that the test proves the
  scenario (the person's review, and [test-guard](../guards/test-guard.md) against weakened tests). A
  tag in a file the verify commands never run still counts. Tags outlive the plan (`.ai1/work/` is
  git-ignored). A shell write of `status: done` (`sed -i`) is not seen by the gate.
- The approval store is outside the repo but not tamper-proof against a determined agent; the brief
  tells the agent not to work around hooks.
- A subagent's own edits to a plan are not in the parent transcript; a plan written only by a
  subagent is not the parent session's until the parent touches it.

# Verified

- `npm test` (2026-11-08): 125 tests, 15 for lanes, now sizing (recipe, compaction restore, gate on Edit and
  shell writes, approval and re-approval, approval wording, escalation by files and lines).
- Entry point fed real hook JSON on a scratch repo: deny with a ready plan, `aprobado` unlocks, the
  edit passes, `git status` clean.
- Behaviour scenarios (2026-11-09): 6 tests in `test/sizing-scenarios.test.mjs` (parsing, fences,
  tag scan exclusions, exact match, no git), 4 in `test/verify.test.mjs` (plan-done closes, stays
  open, no scenarios, coverage line), 2 in `test/lanes.test.mjs` (now `test/sizing.test.mjs`) (gate on Edit/Write/MultiEdit,
  dropped scenarios). Not yet tried on a real plan with scenarios.
- Not yet tried in a live Claude Code session.

# This repo's own customization of the design skill

`.ai1/skills/sizing/customization.md` (2026-11-30): before asking approval, check the design against
`.ai1/config.json` `rules` and the CLAUDE.md principles; a clash goes into the plan and the approval
question. Why: the approved `conductor-grants` design hit the `no-git-permission-grants` deny rule at its
first code edit, after approval.
