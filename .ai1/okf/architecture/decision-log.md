---
type: Component
title: Decision log
description: Local JSONL log of every module run (event, module, decision, ms, characters added), metadata only, read by `ai1 log`.
tags: [hooks, observability, cli]
resource: src/core/decision-log.mjs
sources:
  - id: dispatch
    resource: src/core/hook-dispatch.mjs
    title: Dispatcher that times and logs each module run
  - id: log-command
    resource: src/cli/log-command.mjs
    title: ai1 log
  - id: proposal-0005
    resource: .ai1/later/0005-hook-decision-log.md
    title: Later 0005
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-07T08:02:32Z'
---

Built 2026-11-09 from later 0005; decision in [harness guards](../decisions/harness-guards.md).
Part of the [hook runtime](hook-runtime.md), not of a feature: always on, off with `AI1_DECISION_LOG=0`.

# What is logged

`hook-dispatch.mjs` times every enabled module it runs and appends one line per run, in one write
per hook call, to `<state dir>/decisions-<shortHash(sharedRoot)>.jsonl` (one file per repo, shared
by its worktrees):

`{ at, session, event, tool, module, decision, ms, chars, version, toolUse?, rules?, reason?, delegated?, error?, removed? }` - `version`
is the ai1 version that decided (so a retro tells a problem already fixed from a live one), `reason` a short
code of the situation behind the decision for modules with several (`withReasonCode` of `hook-io`):
okf-upkeep `investigation` / `files` / `structure` / `invalid` / `discarded` / `catch-up`, sizing-approval
`approved` / `not-presented` / `subplans`, verify-gate `stale` / `failed`, sizing-gate `plan-write` /
`inline-script` / `unapproved-ready` / `unapproved-draft`; `delegated` is true in a session started by
`ai1 delegate`. `decision` is
the module's kind (`allow` included, `error` when it threw, `trimmed` for an extra entry when its text
was cut to fit the hook limit, with `removed` the characters left out and `droppedItems` the list items left out, if any; `ai1 log` counts it as a cut, not a run), `chars` the length of the context text or
reason it added, `toolUse` the PreToolUse `tool_use_id` (an opaque id, so the [retro](../features/retro.md)
can find the person's answer), `rules` the rule ids behind an ask or deny (`ruleIds` of
`askDecision`/`denyDecision`: danger, test-guard, repo-rules, config-guard), `error` the signature of a
thrown module: error class + first stack frame inside the plugin as `file:line` (`errorSignature`;
messages and outside frames dropped). A crash of `bin/ai1-hook.mjs` itself is logged as module
`entrypoint`. **No command text, paths or content**, so the log holds nothing private. Above 2 MB the
file moves to `.1` (one old file kept). Write errors are ignored.

A sidecar `decisions-<hash>.repo` holds the repo's folder name and path, written when missing: an
accepted exception to "no paths", local to this machine, read only by `ai1 log --all`, never put in an
issue. Errors also go to `errors-<hash>.json` ([issue report](../features/issue-report.md)). State files
not written for 7 days expire, so a repo unused for a week loses its log (the sidecar comes back with
the next write).

# Reading it

`ai1 log [--session <id>] [--since <hours>] [--all] [--json]`: the ai1 versions behind the selection; per
module, runs, decisions by kind, total / average / max ms, characters added, errors, rules and reasons,
slowest first; then the latest 10 asks, refusals, blocks and errors. `--all` covers every repo on this
machine (the [retro](../features/retro.md)).

Two things come from the session transcripts (`~/.claude/projects/*/<session>.jsonl`), read only for
the selected entries and never written to the log:
- **asks answered**: the tool_result of the asked call (and its subagents'), `approved` or `refused`;
- **the agent after its blocks**: for each Stop block, the turn it forced, from its `Stop hook feedback`
  message to the next block or the person's next prompt, matched to the log line by session, module and
  time (within 60 s). Its outcome is the strongest of its tool calls: `bundle` (wrote `.ai1/okf/`),
  `file` (edited another file), `command` (a shell command that may write, e.g. running the tests),
  `read`, or `nothing` (only text, the "nothing to record" answer). Modules that blocked together share
  that turn and its outcome. A block with no transcript or no matching turn counts as `unknown`.
  First run on the real logs (2026-12-07): every block of the week found its turn. `/ai1:core-report-issue` points to it for a hook that misfires or is slow.

Hooks write to `${CLAUDE_PLUGIN_DATA}/state`; a shell has no such variable, so the CLI reads every
candidate (`listStateDirectoriesToRead`): that dir when set, else each `~/.claude/plugins/data/ai1-*/state`
and `~/.cache/ai1`, merged by time. Until 2026-11-09 `ai1 log` read only `~/.cache/ai1` from a shell
and found nothing.

# Cost

Measured 2026-11-09: the append costs 0.115 ms per hook call (1,000 calls of 5 entries, in process);
on the entry point (Node start ~120-160 ms) the difference is below the noise of 50 runs.
Tests set `AI1_DECISION_LOG=0` (`test/helpers.mjs`) so a test run never writes to the person's log.

Tests: `test/decision-log.test.mjs`.
