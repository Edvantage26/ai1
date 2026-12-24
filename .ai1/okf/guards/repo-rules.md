---
type: Component
title: repo-rules
description: PreToolUse guard that applies the repo's own rules from `rules` in .ai1/config.json (ask or deny matching shell commands and edits), the commit check that applies the ones marked `commit` to every commit, and the /ai1:danger-write-rule skill that picks the mechanism and writes them.
tags: [guard, hooks, config, rules]
resource: src/guards/repo-rules.mjs
sources:
  - id: rules-config
    resource: src/core/repo-rules-config.mjs
    title: Rule validation
  - id: write-rule-skill
    resource: skills/danger-write-rule/SKILL.md
    title: /ai1:danger-write-rule
  - id: rule-offer
    resource: src/guards/rule-offer.mjs
    title: lasting correction -> offer the skill
  - id: commit-checker
    resource: templates/hooks/check-rules.mjs
    title: standalone commit checker (.ai1/hooks/check-rules.mjs)
  - id: commit-hook
    resource: src/rules/commit-hook.mjs
    title: ai1 rules install-hook, commit-checker-start
  - id: proposal-0006
    resource: .ai1/later/0006-repo-rules.md
    title: Later 0006
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-24T18:37:54Z'
---

Feature `danger` (on by default), PreToolUse on Edit, Write, MultiEdit, NotebookEdit and Bash.
Built 2026-11-09 from later 0006; decision in [harness guards](../decisions/harness-guards.md).

# Contract

`rules` in `.ai1/config.json` ([contract](../architecture/harness-contract.md)), a list of:

```json
{ "id": "use-pnpm", "on": "bash", "pattern": "^npm (install|i|ci)\\b", "action": "deny", "message": "this repo uses pnpm: run pnpm install." }
{ "id": "generated-code", "on": "edit", "paths": ["src/generated/**"], "action": "deny", "message": "generated: change the schema and run codegen." }
```

- `on: bash`: `pattern` (required) is tested against each simple command of the line, as split by
  `shell-parse` (words joined by one space, quotes removed; `bash -c`, `eval` and `find -exec` unwrapped).
- `on: edit`: `paths` (globs from the repo root) limit the files; `pattern` is tested against the new
  text only (`new_string`, written `content`, MultiEdit new strings, `new_source`). At least one of the two.
- `on: mcp` (since v0.42.3): `tool` (regex) is tested against the MCP tool name and `pattern` against the
  call's `tool_input` as JSON (capped at 20,000 characters); at least one of the two. The PreToolUse
  matcher in hooks/hooks.json includes `mcp__.*`, and only repo-rules loads for MCP calls (its `toolNames`
  has `mcp__*`, a prefix match in `modulesForEvent`). Found setting up a repo whose database is also
  reachable through an MCP server: a heavy query that way escaped every rule.
- `flags` (since v0.42.3): `i`, `m`, `s`, `u` for `pattern` and `tool`. Without them a case-insensitive
  rule had to spell `[Ss][Ee][Ll]...`, which also hit the 300-character limit.
- `action`: `ask` or `deny` (deny wins when several match; the reason lists every match as `[id] message`).
- Validation (`src/core/repo-rules-config.mjs`): kebab-case unique `id`, known fields only, `message`
  required, `pattern` compiles and is at most 300 characters. A bad rule is **dropped with a notice**
  at session start, never an error, so one rule cannot switch ai1 off; `rules` that is not a list
  makes the config invalid like any type error. Tested input is capped at 20,000 characters.
- `why` (since 2026-12-24): the incident or decision behind the rule, one line, so a later reader can
  judge whether it still holds.
- `examples` (since 2026-12-24): `{ catches: [...], allows: [...] }`, tested against `pattern`, else
  `tool`, else `paths`. A rule that misses a `catches` or matches an `allows` gets a session-start notice
  by id and **still runs** (a wrong example must not switch a guard off).
- `commit` (since 2026-12-24, edit rules only): also checked on commits; see below.
- `ai1 status` lists the active rules and why the others are ignored, and with commit rules a
  `commit rules:` line (checker current/outdated/missing, pre-commit hook wired or not).

# Commit check (since 2026-12-24)

The agent hook only sees Claude Code's tool calls; a person's commit, another agent or CI never did.
An edit rule with `"commit": true` is also checked by `.ai1/hooks/check-rules.mjs`, a **standalone,
committed** copy of `templates/hooks/check-rules.mjs` (plain Node, no imports from the plugin), because
`ai1` is on the PATH only inside Claude Code sessions. Anyone with Node and git gets it.

- `--staged` (pre-commit) or `--range A..B` (CI). Reads `git diff -U0 -w` (whitespace-only changes are
  not added lines) and tests `pattern` against **each added line** of the files `paths` covers, printing
  `file:line [id] message`; a `paths`-only rule reports any change to those files (`--name-only`).
  Only added lines: code already in the repo never blocks, so no baseline file (Notion's and Betterer's
  baselines are known for merge conflicts). `deny` exits 1; `ask` only warns (a hook cannot ask).
  Fails open on no git, no config, a pattern that does not compile; a rule the agent side would drop
  (bad `action`, `flags`, `paths`, id) is skipped with a notice, so it never acts differently at commit.
  `--range` without a usable `A..B` (also `--range=A..B`) exits 2, so a CI job does not pass unchecked.
  `---`/`+++` count as headers only before a file's first hunk (an added `++ x` line is a line), and
  header paths drop git's trailing tab and are C-unquoted; changed files come from `--name-only -z`.
- Opt-in per rule because agent rules reused at commit break: "never hand-edit `generated/`" would
  refuse every regenerated commit, and a pattern anchored on a surrounding key (`"dependencies":`)
  misses one more entry in an existing block (why this repo's `no-npm-dependencies` stays agent-only).
- The checker carries its own copy of the glob matcher; `test/commit-rules-check.test.mjs` checks it
  produces the same regexps as `src/core/path-glob.mjs`.
- `ai1 rules install-hook` (`src/rules/commit-hook.mjs`) writes the checker and `<git-path hooks>/pre-commit`
  (marked, so a re-run updates its own hook): `if [ ! -f <checker> ]; then :; elif command -v node ...; then node .ai1/hooks/check-rules.mjs
  --staged || exit 1; else echo "ai1: node not found, repo rules not checked"; fi`. With another
  pre-commit hook or a manager (husky, lefthook, pre-commit, `core.hooksPath`) it writes no hook and
  prints the line to add. `.git/hooks` is per clone and shared by its worktrees, so the hook does nothing
  in a checkout whose branch has no checker yet; teams wire the line in their manager.
- `commit-checker-start` (SessionStart, feature `danger`) says when the committed checker differs from
  this ai1's (line endings ignored) and there are commit rules. `/ai1:core-setup-repo` and
  `/ai1:danger-write-rule` offer `install-hook`.
- `git commit --no-verify` skips it: the hook protects against forgetting; CI with `--range` is the hard stop.

# Writing rules

The ladder (since 2026-12-24), first step of the skill: pick the **lowest rung that can check it** -
(1) the language or a tool of the project (type, lint rule, architecture test), run by verify and CI;
(2) a pattern in files: an `edit` rule, with `commit` when people or tools write those files too;
(3) a command or MCP call: a `bash`/`mcp` rule, agent only; (4) a judgement: a CLAUDE.md line. New rules
start as `ask` and move to `deny` once they show no false positives (Factory's warn-then-error). Offers
come from the person's corrections (`rule-offer`) and, since 2026-12-24, from the agent's own findings:
a root cause in `/ai1:verify-debug-systematically` and a real bug from the end-of-phase review of
`/ai1:sizing-design-before-code` that could come back elsewhere. Not in the craft brief: its ~300
characters broke the session-start budget.

`/ai1:danger-write-rule` turns a correction ("never do X again") or a CLAUDE.md line into one rule:
pins down what it catches, `ask` vs `deny` and the message, checks the pattern against examples,
shows the JSON and adds it with Edit after a yes - where [config-guard](config-guard.md) asks the
person once more (that prompt is the final approval). It offers to remove the CLAUDE.md line it
replaces. Anthropic's `hookify` plugin does the same per person (`.claude/hookify.*.local.md`); ai1
rules are versioned with the repo.

Its route (2026-11-18): `rule-offer` (UserPromptSubmit, feature `danger`) matches a lasting correction
("no vuelvas a", "que no pase más", "nunca más", "never do that again", "don't ever") and tells the
agent to do what was asked first, then offer the rule in one line; a correction of how an ai1 skill
works goes to /ai1:core-customize-skill, and a way of working no guard can check to a CLAUDE.md
project rule (since 2026-12-12; repeated directions without "never again" have their own route,
`project-rule-offer` in [okf](../features/okf.md)). Narrow on purpose: "bloquea" alone is usually about the
product. Tests: `test/skill-routes.test.mjs`.

This repo uses it on itself (2026-11-09): `no-npm-dependencies` (deny adding dependencies to
`package.json`) and `no-git-permission-grants` (deny writing a `Bash(git commit|push ...)` permission in
the plugin's code, skills, templates, hooks or schema), plus the credential deny rules from
`ai1 init --deny-credentials`. A rule against internal hostnames was left out: its pattern would have
to name them in a committed file of a public repo; repo rules have no local, uncommitted layer.

Tests: `test/repo-rules.test.mjs`, `test/commit-rules-check.test.mjs`, `test/commit-hook-install.test.mjs`
(both on the Windows CI job), `test/guardrail-offers.test.mjs`.
