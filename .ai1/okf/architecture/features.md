---
type: Architecture
title: Features
description: What a repo chooses in .ai1/config.json; each hook module belongs to one feature.
tags: [features, config]
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-11-28T20:34:44Z'
sources:
  - id: features-source
    resource: src/core/features.mjs
    title: Feature registry
---

Features replaced profiles on 2026-10-31 (see [profiles](profiles.md), deprecated). Since v0.36.0
every feature is on unless the repo switches it off in `.ai1/config.json` (`features.<id>: false`;
`true` is accepted and changes nothing), see [all features on](/decisions/all-features-on.md).
Features that need something from the repo start in a basic mode (worktrees with the recipe worked
out from the repo, design quiet without a frontend). Each module declares `feature`, and runs only
when that feature is on, unless the repo switches the single module off with `modules.<id>: false`.

| Feature | Default | Modules | Ships |
|---|---|---|---|
| `okf` | on | `okf-index` (SessionStart), `okf-claude-md` (SessionStart), `okf-recall` (UserPromptSubmit), `okf-file-context` (PostToolUse Read/Edit/Write/MultiEdit), `okf-upkeep` (Stop) | OKF pack skills and agents, see [okf feature](/features/okf.md) |
| `danger` | on | `danger` (PreToolUse Bash), `config-guard` and `repo-rules` (PreToolUse Edit/Write/MultiEdit/NotebookEdit/Bash), `rule-offer` (UserPromptSubmit) | `/ai1:danger-write-rule`, see [danger guard](/guards/danger.md), [config-guard](/guards/config-guard.md), [repo-rules](/guards/repo-rules.md) |
| `craft` | on | `craft-brief` (SessionStart) | see [craft feature](/features/craft.md) |
| `verify` | on | `verify-gate` (Stop), `test-guard` (PreToolUse Edit/Write/MultiEdit/Bash, see [test-guard](/guards/test-guard.md)), `fix-loop` (PostToolUse Edit/Write/MultiEdit), `tool-loop` (PreToolUse Bash/Edit/Write/MultiEdit/NotebookEdit), `llm-brief` (SessionStart) | `ai1 verify`, `ai1 step-done`, `/ai1:verify-debug-systematically`, `/ai1:verify-evaluate-llm-prompts`, see [verify feature](/features/verify.md) |
| `sizing` | on | `sizing-brief` (SessionStart), `sizing-approval` (UserPromptSubmit), `sizing-gate` and `sizing-escalate` (PreToolUse Edit/Write/Bash) | `/ai1:sizing-design-before-code`, see [sizing feature](/features/sizing.md) |
| `worktrees` | on | `worktree-brief` (SessionStart), `worktree-reminder` (UserPromptSubmit) | `/ai1:worktrees-plan-recipe`, `ai1 worktree`, see [worktrees feature](/features/worktrees.md) |
| `later` | on | `later-brief` (SessionStart), `later-recall` (UserPromptSubmit), `later-upkeep` (Stop) | `/ai1:later-write`, `ai1 later`, see [later feature](/features/later.md) (called `rfc` until v0.17 and `proposals` until v0.24) |
| `maintenance` | on | none of its own: gates `okf-claude-md` and `okf-index`'s bundle health to maintainers; its periodic tasks are built-in routines told by `routine-notice` | `ai1 maintain`, see [maintenance feature](/features/maintenance.md) |
| `routines` | on | `routine-notice` (SessionStart) | `/ai1:routines-set-routine`, `ai1 routine`, see [routines feature](/features/routines.md) |
| `watches` | on | `watch-notice` (SessionStart), `watch-release-detect` (PostToolUse Bash) | `/ai1:watches-follow-release`, `ai1 watch`, see [watches feature](/features/watches.md) |
| `messages` | on | none | `/ai1:messages-draft-message`, `ai1 contacts`, see [messages feature](/features/messages.md) |
| `design` | on | `design-brief` (SessionStart), `design-detect` (PostToolUse Edit/Write/MultiEdit) | see [design feature](/features/design.md) |
| `storyboard` | on | `storyboard-reminder` (Stop) | `/ai1:storyboard-record-flow`, `ai1 storyboard`, see [storyboard feature](/features/storyboard.md) |
| `core` | always on | `brief` (SessionStart), `issue-offer` (UserPromptSubmit), `issue-guard` (PreToolUse Bash), `local-sync-start` (SessionStart) and `local-sync-stop` (Stop), see [person within a project](person-project-scope.md#automatic-sync) | `/ai1:core-report-issue`, see [issue report](/features/issue-report.md) |

Retiring a feature or a module never breaks a repo that still names it: its id goes to a retired set in
`src/core/config.mjs` (`RETIRED_MODULE_IDS`; renames to `RENAMED_*_IDS`), so the setting is ignored
without an "unknown" warning, and it stays in `schema/ai1.schema.json` as `deprecated: true` ("ignored
since vX"), so editors do not flag the config (`test/config.test.mjs` checks it). `isFeatureEnabled`
already returns false for an id it does not know. A feature's usage can be measured before retiring it
by counting its Skill calls (`"skill":"ai1:<name>"`) and its CLI commands in the session transcripts and
its data files in the repos (see the usage notes of [watches](/features/watches.md)).

Feature choice is per repo because plugin options (`userConfig`) are stored per user only in
Claude Code; the repo file travels with the code. [/ai1:core-setup-repo](/features/init.md) writes it.

Limitation: plugin skills cannot be switched off by a feature. With `okf` off, its hooks stay
silent but `/ai1:okf-maintain-knowledge` and `/ai1:okf-validate-bundle` are still listed.
