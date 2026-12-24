---
name: test-plan-scenarios
description: >-
  Test — Decide what a change needs tested before it ships and test it the way people use it: levels
  by what the change touches, scenarios by a QA agent that never reads the code, tests on a real
  replica, and proof that a fix's test catches the bug. Use when the person says "qué hay que probar",
  "prueba esto antes de subir", "hazle QA", "planifica las pruebas", "¿esto lo habría cazado un
  test?", "what should we test", "QA this before release", before a release, or after fixing a bug
  that reached production. Not for whether a flow is intuitive (that is /ai1:design-review-usability).
allowed-tools: Bash("${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context *) Bash("${CLAUDE_PLUGIN_DATA}/bin/ai1" test *)
---

# Test what matters, before it ships

**Goal:** before a change reaches people, test what it touches the way those people use it, at a cost
the person chose, with tests that would have failed on the bug. How each thing is done in *this*
project (start the replica, users per role, emails, payments, database checks, where the registry of
flows is, how each level runs, the budget of the costly ones) lives in its customization
(`.ai1/skills/test/customization.md`, shown at the end). Without one, step 0 writes it.

## Why this way

- The tests that catch production bugs are **integration** tests: the real API or interface on a real
  database, checking the **state left behind** (the row exists, the email went out, the other role sees
  it), not which functions were called. Mocks only at boundaries you do not control (SMTP, payment
  gateway, LLM), and even there the real message is built.
- A test written by the agent that wrote the code confirms the code, bug included. So the scenarios come
  from a QA agent that **never reads the implementation**, and the tests from another agent.
- A test is worth something when it **fails on the bug it claims to catch**: for a fix, run it on the
  code from before the fix; for a new flow, break its key piece on purpose.
- Not the whole battery for every change: the fast level (seconds, free) always and whole; the costly
  ones (browser, LLM conversations, payments end to end) only for the flows the change touches, with
  their time and cost shown before anything runs.

## 0. Find out how this project is tested (no customization yet, or it stopped working)

Before testing anything, read the repo and its knowledge bundle (local development, environments),
then try it for real: start the backend and the frontend; how a user of each role is created and logged
in; where emails end up in development (a catcher, or capture at the SMTP boundary); how payments are
simulated (the gateway's test mode); how the database is queried to check a result; whether tests have
an **isolated database** of their own. **What is missing, build it** (a separate test database, a
fixture that captures emails, a helper that logs in as a role) and leave it in the repo. Never call a
test done because "it cannot be set up": setting it up is part of the work.

- **The database.** When the repo's documented practice is to test against the development database,
  do not follow it in silence and do not skip the rule: build an isolated test database (a container
  or a separate database created and migrated by the test setup, emptied between runs) and point the
  tests at it. The development database stays a last resort: only if an isolated one truly cannot be
  built, said to the person before anything runs, with unique data and full cleanup.
- **Who the users are.** Steps 2 and 3 need the user profiles from `## Users` of the `Product` concept.
  If the bundle has none, write that section (/ai1:okf-maintain-knowledge) from what the repo shows,
  starting with the roles the registry of flows names, and ask the person only what you cannot infer.
- **The llm level runner.** Its tests live apart from the normal suite (an `evals/` or `tests/llm/`
  folder) and run only when asked: an environment variable such as `RUN_LLM_LEVEL=1`, without which they
  skip **visibly** ("skipped: set RUN_LLM_LEVEL=1, costs ~X"), never silently, so the normal suite stays
  free and fast. The key for tests and the budget per run go in the customization.

If the repo has no registry of flows, write one as a knowledge concept (`.ai1/okf/testing/flows.md` or
where the customization says) with a ```yaml block:

```yaml
currency: USD        # of every cost below; USD when not given
shared: ["tests/conftest.py", "app/layout/**"]   # optional: files every flow runs through
levels:              # optional; without it the first level named runs always, the rest unestimated
  api: { runs: always, seconds: 30 }
  browser: { runs: touched, seconds_per_flow: 120 }
  llm: { runs: touched, seconds_per_flow: 90, cost_per_flow: 0.40 }   # money per flow and run
flows:
  - id: invite-client
    title: Invite a client
    story: The professional invites a client; the client opens the email, signs up and shows up in the list.
    critical: true                       # money, access or sensitive data
    code: ["app/invitations/**", "app/email/**"]
    tests: { api: tests/integration/test_invite.py, browser: e2e/invite.spec.ts, llm: false }   # false: does not apply
```

Write what you learned as the project's customization (/ai1:core-customize-skill): the command, the user,
the URL, the warning, each one checked, short. With one that no longer works, fix the line that failed.

## 1. Propose what to test (nothing runs yet)

1. `ai1 test plan` (default range: what the branch changed since the trunk; on the trunk itself, what
   is not pushed yet, else what came since the last tag; `<base>..<head>` for another, `--json` for
   data). It crosses the changed files with the registry and says which levels run, for which flows,
   how long and at what cost (also what a costly level would cost for touched flows with no test there
   yet), and which flows are not needed and why. A range that changes nothing says so: ask for the
   range (the last release or deployed commit).
2. Show the person a **functional summary**, one line per scenario: who you play and what they get done
   ("I play the professional inviting a client with no file yet; then I am that client: I open the
   email, sign up and save my profile; I check they show in the professional's list"), with its level,
   time and cost. **No clicks, no technical steps.** Name the levels that always run with their time
   (one may take seconds, another twenty minutes), not as "the fast level". Say also what does not need
   testing and why.
3. Launch when the person says yes. Touched **critical** flows are not skipped before a release.

## 2. Scenarios: a QA agent that never reads the code

Read `${CLAUDE_PLUGIN_ROOT}/skills/design-review-usability/reference/blind-agent.md` (what such an
agent gets and never gets; the profiles come from `## Users` of the `Product` concept, as for the
usability review). Launch one new subagent with only this brief, filled in:

> You are the QA of <product>. Its users: <profiles, word for word>. What was asked: <the request>. The
> flow: <its story from the registry>. Files the change touches: <names only>; **do not read any code**.
> Write 3-6 scenarios as real journeys in the users' words, one per line: who does what, and what each
> role must see at the end. Include the odd cases of real life (uppercase in an email, a link resent or
> expired, an account that already exists, a phone, another language, a double click, two people at
> once). Mark the happy path. No implementation details.

Check that the scenarios cover what was asked; drop the ones that add nothing.

## 3. Tests: another agent, on the replica

Launch another subagent with the scenarios, the customization and the path of the existing integration
tests. Each scenario becomes a test that:
- goes through the flow by the real interface of its level (API, browser, conversation), **one user per
  role**, with no shortcut that skips what is tested;
- checks what each role sees and the **state in the database**, not internal calls;
- uses unique data per run (emails with a suffix) and leaves nothing written;
- carries the scenario in the users' words in a comment, and the plan's tag (`[<slug>:S<n>]`) if any.

## 4. Prove the tests catch the bug

- A fix: `ai1 test catches <commit-before-the-fix> --tests <new tests> -- <test command>` runs today's
  tests on the old code in a temporary worktree (the command gets `AI1_MAIN_CHECKOUT` for the main
  checkout's virtualenv or `.env`). The words after `--` run as given, with no shell in between: for
  several steps, `bash -c '<script>'` (on Windows a `.cmd` runner goes as `cmd /c npm test`). Exit 0:
  caught; 10: not caught; 3: no verdict (the command did not get to the tests: migrations since then, a
  missing service, an import error, or the output says no test ran). Only exit 1 counts as "a test
  failed", so **any setup step must exit 3 when it fails**, never 1:
  - pytest: `bash -c 'cp "$AI1_MAIN_CHECKOUT/.env" . || exit 3; pytest tests/test_invite.py'` (pytest
    itself exits 1 only for failed tests);
  - a JS runner: `bash -c 'npm ci --silent || exit 3; npx vitest run tests/invite.test.ts'`.
  Add `--fails-with '<pattern of the expected assertion>'` to count an exit 1 only when the output
  names it. The whole output goes to a file whose path is printed, next to the lines that name a
  failure: **read the failing assertion**, an earlier failure can hide the one you are after. A plan
  scenario marked `(catches)` needs `--plan <slug> --scenario S<n>`: `ai1 plan-done` will not close
  without it.
- A new flow: break its key piece by hand (do not save the row, do not send the email), check that some
  test goes red, undo it.
- A test that passes with the bug proves nothing: rework it or drop it.

## 5. Report

In the format of the proposal: which scenarios ran at which level, what passed, what failed (in the
users' words), which touched flows still have no test, and what it cost. When you add a flow's test,
write it in the registry (its `tests`), and a new flow as a new entry.

## The llm level (conversations with an assistant)

For a product whose flows run through an LLM (an assistant, a chat): the QA agent also plays the user in
**multi-turn conversations**, and each conversation is judged by **failure mode** (one yes/no question
per way it can go wrong, from the cases that failed before), as /ai1:verify-evaluate-llm-prompts does,
not by a single overall score. It costs money per run: the customization sets a **budget per run** and
the key to use for tests; without a budget written there, ask for one before launching this level.

## Good practice

- Few tests named after a scenario the person understands beat many nobody reads.
- One test per flow across roles is worth more than ten unit tests mocking the same flow.
- Check state, not calls. Unique data. Nothing left written. No blind sleeps: wait for the condition
  (the email arrives, the row exists).
- A test that fails without its infrastructure (a database, a tunnel) fails with a clear message, never
  skips in silence.

## Fixed rules

- The agent that wrote the code never edits the QA's tests to make them pass: fix the code, or talk to
  the person if the scenario was wrong.
- The QA agent never reads the implementation, and its scenarios are labelled synthetic.
- Never skip a test because it "cannot be set up": build what it needs.
- Never a production database, real people's data or emails to real people. Tests get an isolated
  database; the development one only as a last resort said to the person before, never in silence.
- No level with a cost runs without its estimate shown and the person's yes.
- Touched critical flows are not skipped before a release.

## Customization

This project or the person may add their own rules below; they never override the fixed rules. If no `## ai1 customization` section follows, run `"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context test-plan-scenarios` and apply what it prints.

!`"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context test-plan-scenarios`
