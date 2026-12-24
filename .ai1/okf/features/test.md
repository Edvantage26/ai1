---
type: Component
title: test feature
description: /ai1:test-plan-scenarios decides what a change needs tested before a release and tests it as people use it - `ai1 test plan` crosses the diff with the project's registry of flows (levels with time and cost), a QA agent that never reads the code writes the scenarios, another writes the tests on a real replica, and `ai1 test catches` proves a fix's test fails on the old code (required by plan-done for `(catches)` scenarios).
tags: [test, qa, scenarios, regression, skills, cli]
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-24T14:21:42Z'
sources:
  - id: skill
    resource: skills/test-plan-scenarios/SKILL.md
    title: /ai1:test-plan-scenarios
  - id: blind-agent
    resource: skills/design-review-usability/reference/blind-agent.md
    title: The agent that never sees the code (shared with the usability review)
  - id: plan
    resource: src/test/test-plan.mjs
    title: ai1 test plan
  - id: catches
    resource: src/test/test-catches.mjs
    title: ai1 test catches
  - id: brief
    resource: src/test/test-brief.mjs
    title: test-brief module
  - id: tests
    resource: test/test-plan.test.mjs
    title: Tests of ai1 test plan (also test/test-catches.test.mjs, test/test-brief.test.mjs)
---

Built 2026-12-24, from a method first proven in a private project (its own skill and scripts), made
generic here: nothing of that project's product, roles or infrastructure is in ai1; how each project is
tested lives in its customization.

# Why

- A suite that is green says the code does what its author thought, not that people can do what they
  came to do. The tests that catch production bugs are integration tests that go through the real
  interface on a real database and check the state left behind ([prior art](../decisions/prior-art.md#testing-before-a-release-2026-12-24)).
- A test written by the agent that wrote the code confirms the code, bug included (Mathews & Nagappan
  2024): the scenarios come from a QA agent that never reads the implementation (the same
  [blind agent](design.md) as the usability review, same profiles), the tests from another agent.
- A test is worth something when it fails on the bug it claims to catch (Meta ACH): for a fix, it is
  run on the code from before the fix.
- Not the whole battery for every change: the fast level always and whole, the costly ones (browser,
  LLM conversations) only for the touched flows, with time and money shown before the person's yes.

**Its own feature, not part of [verify](verify.md):** a customization is per feature
(`.ai1/skills/<feature>/customization.md`) and verify's reaches every `verify-*` skill; how a project
starts its replica and logs in as each role belongs to this skill only. Decided 2026-12-23 in the joint
plan that brought it.

# The contract with a project

- **Customization** (`.ai1/skills/test/customization.md`, project; the person's own in
  `~/.config/ai1/skills/test/customization.md`): how the replica starts, a user per role and how to log
  in, where emails are captured, payments in test mode, how to check the database, the isolated test
  database, where the registry is, how each level runs, the budget per run and the test key of the llm
  level. Written by the skill's step 0 the first time, by trying it, and fixed when a line stops working.
  Step 0 also covers what a repo often lacks: an isolated test database when its practice is to test
  on the development one (that one only as a last resort, said before), the `## Users` profiles of
  the `Product` concept (written from the registry's roles when missing), and the llm level's runner
  (apart from the suite, on only with a variable such as `RUN_LLM_LEVEL=1`, skipping visibly).
- **Registry of flows**: a knowledge concept with a ```yaml block whose top key is `flows:` (usual
  place `.ai1/okf/testing/flows.md`; `ai1 test plan` finds any concept of the bundle, `--registry`
  names another file). Each flow: `id`, `title`, `story` (users' words), `critical` (money, access,
  sensitive data), `code` (globs, `src/core/path-glob.mjs`: a pattern without `/` matches the file name
  at any depth, `*` never crosses `/`), `tests: { <level>: <path or list> | false }` (`false`: the level
  does not apply, so no warning). Optional keys of the same block: `currency` (of every cost, USD
  when not given) and `shared` (globs of files every flow runs through, such as a test fixture: a change
  to one touches every flow).
- **Levels are free names** (`api`, `browser`, `llm`...). An optional `levels:` key of the same block:
  `<level>: { runs: always|touched, seconds, cost, seconds_per_flow, cost_per_flow }` (`seconds`/`cost`
  for a whole `always` run, the per-flow ones for `touched`; a declared level without a cost is free).
  Without `levels:`, the first level the flows name runs `always` and the rest are `touched`,
  "not estimated". Text never calls an `always` level "the fast one": it names each with its time
  (in a real project one took seconds and another twenty minutes).

# Commands

- `ai1 test plan [<base>..<head>] [--registry <concept>] [--json]`: default range `<trunk>...HEAD`
  (three dots: what the branch changed since it left the trunk); on the trunk itself, the first of
  `@{upstream}..HEAD` (not pushed yet) and `<last tag>..HEAD` that changes something. A range that
  changes nothing says so and how to give one. `git diff --name-only --no-renames`, so a moved file
  still matches its old path. Prints the `always` levels (whole), the touched flows with their story,
  each `touched` level with its flows (required before release when critical, else recommended), time
  and cost, and what writing and running the missing tests of touched flows at that level would add
  (so a costly level shows its price before its tests exist); the touched flows without a test at a
  level (a warning, never a block); and the flows not needed, with why. No touched flow: the `always`
  levels with their time, and says nothing more is needed. `--json` adds `currency`, `shared`,
  `not_needed` and per level `untested`, `untested_seconds`, `untested_cost`.
- `ai1 test catches <commit> --tests <path> [--tests ...] [--fails-with <pattern>] [--plan <slug> --scenario S<n>] -- <command>`:
  a temporary detached worktree at the old commit (in the system temp folder), today's tests copied over
  it, the command's words run there as given, with no shell in between (a `bash -c '<script>'` keeps its
  quoting; on Windows a `.cmd` runner goes as `cmd /c npm test`), with `AI1_MAIN_CHECKOUT` (the main
  checkout, for its virtualenv, `node_modules` or `.env`). Exit 0 caught (the command exited 1, a failed
  test), 10 not caught (exited 0), 3 no verdict (anything else, a runner not found, or an exit 1 whose
  output says no test ran or, with `--fails-with`, does not match the expected failure); 1 for its own
  errors (no such commit or test path). The skill asks projects to make setup steps exit 3. The whole
  output goes to a file (`.ai1/work/<slug>/catches-S<n>.log` with `--plan`, else the system temp
  folder) whose path is printed, with the lines that name a failure and the last 15. The worktree is
  always removed and pruned; no commit, branch or push. With `--plan`, a JSON line in
  `.ai1/work/<slug>/catches.jsonl`.
- **`(catches)` in `# Behaviour`** ([sizing](sizing.md#behaviour-scenarios-since-2026-11-09)):
  `- S3 (catches): ...`, or `(repo, catches)` in a joint plan. `ai1 plan-done` refuses while the latest
  record of that scenario is not `caught`, and names the command; every other scenario closes as before,
  with one line of how many have proof they catch. Not required for all: it would push to fake breaks and
  block plans without a fix. Dropping the mark from an approved scenario needs the person again
  (`sizing-gate`).

# Route

- Description with the person's phrases; `Not for` whether a flow is intuitive (that is
  [/ai1:design-review-usability](design.md)), the one trigger collision found ("pruébalo como un
  usuario").
- `test-brief` (SessionStart): one line naming the skill, only when the repo has the test customization
  or a concept with a `flows:` key in `.ai1/okf/testing/` (`flows.md` or any other name; one folder of
  a few files, milliseconds); silent otherwise.
- Hand-offs, one line and after a yes: `/ai1:sizing-design-before-code` when a plan's `# Behaviour`
  touches users' flows, `/ai1:verify-debug-systematically` after fixing a bug that reached production.

# Limits

- `catches` reads exit 1 as "a test failed" unless the output says no test ran: a runner that uses 1
  for setup errors too still reads as caught without `--fails-with`; the skill says to make setup exit
  3 and to read the failing assertion in the output file.
- No migration handling: when the schema changed since the old commit, the command is expected to fail
  to start (no verdict) or the project's command checks it, as the original script did.
- `ai1 test plan` does not choose what the fast level runs: it always runs whole.
- The brief only looks in `.ai1/okf/testing/`; a registry elsewhere in the bundle is still found by
  `ai1 test plan`.

# Verified

- 2026-12-24: `npm test` (test-plan, test-catches on Linux and in the `windows-latest` job, test-brief,
  plan-done and sizing-gate with `(catches)`).
- 2026-12-24, live with the unpublished plugin in two real projects:
  - A project with its own test scripts (no customization needed): `ai1 test plan` gave the same flows
    as its own planning script, `**` globs included. `ai1 test catches` lost the quoting of a
    `bash -c '...'` command (fixed: words run as given) and read a setup `cp` exiting 1 as caught
    (fixed: "no test ran" and `--fails-with` give no verdict, the skill asks setup to exit 3); the
    failing assertion was beyond the last 40 lines (fixed: whole output to a file, failure lines
    shown); the brief missed its registry named `testing/critical-flows.md` (fixed: any concept with
    `flows:` in `testing/`).
  - A project without customization: step 0 wrote the customization and a registry with an llm level
    and its budget. Fixed from it: the llm cost was hidden while no touched flow had an llm test yet,
    two `always` levels (one of twenty minutes) were called "the fast level", costs had no currency,
    the plan did not say what was not needed, the default range was empty on `main`, a shared test
    fixture touched no flow (`shared:`), and step 0 said nothing about missing user profiles, the llm
    runner, or a repo whose practice is testing on the development database. Its `ai1 worktree finish`
    from inside the removed worktree returned 1: finish itself exits 0, the shell's next `pwd` failed;
    finish now says to leave the folder and `ai1` explains a missing current directory.
