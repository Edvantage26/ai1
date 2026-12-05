---
type: Architecture
title: Skill customization - project and user customizations
description: How a repo or a person adds rules to an ai1 skill without touching the plugin - customization files injected when the skill loads (ai1 skill-context), the customization index and its test, Fixed rules, the fork_opener plugin option and /ai1:core-customize-skill.
tags: [skills, customization, userConfig, cli]
resource: src/core/skill-customization.mjs
sources:
  - id: customization-index
    resource: src/core/skill-customization-index.mjs
    title: which skills are customizable, at which scopes, or why not
  - id: skill-context-command
    resource: src/cli/skill-context-command.mjs
    title: ai1 skill-context <skill> | --list
  - id: coherence-test
    resource: test/skill-customization.test.mjs
    title: loader tests and the index/SKILL.md coherence test
  - id: customize-skill
    resource: skills/core-customize-skill/SKILL.md
    title: /ai1:core-customize-skill
  - id: fork-opener
    resource: src/session/fork-host.mjs
    title: applyForkOpener
  - id: proposal-0001
    resource: .ai1/later/0001-skill-customization.md
    title: Later 0001
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-05T18:30:57Z'
---

Built 2026-11-09 from later 0001 (phases 0-2); decision in
[skill customization decision](../decisions/skill-customization.md). A plugin skill runs from the
user's cache and a project cannot replace or extend it (see
[plugin layout](plugin-layout.md#what-a-project-can-change-in-a-plugin-skill)), so ai1 injects the
customization itself.

# Two scopes

| Scope | Where | For |
|---|---|---|
| Project | `.ai1/skills/<feature>/customization.md`, committed | rules of this repo, for everyone |
| Person (prose) | `~/.config/ai1/skills/<feature>/customization.md` (`$XDG_CONFIG_HOME/ai1/...`) | habits, in every repo |
| Person (values) | plugin `userConfig` in `/config` (today: `fork_opener`) | tools of the person |
| Plugin | `<plugin install folder>/ai1/skills/<feature>/customization.md` of another enabled plugin | a person's or team's private pack, on any machine where the plugin is installed |

`<feature>` is the skill folder prefix (`session-fork-conversation` -> `session`); the okf skills share
`okf`. Not `${CLAUDE_PLUGIN_DATA}`: it is deleted on uninstall. There is no per-feature
`settings.json`: project data stays in `.ai1/config.json` `modules.*` and the worktree recipe.

# How it reaches the model

Each customizable `SKILL.md` ends with `## Fixed rules`, a `## Customization` paragraph and, as its
last line, `` !`"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context <skill>` ``. When the skill is invoked,
Claude Code runs it in the session's directory and puts its output in place of the line, so the model
gets one block: procedure, fixed rules, then `## ai1 customization` with the project customization (the
worktree's own first, else the main checkout's), the person's, and a footer: offer once to save a
correction with /ai1:core-customize-skill, and the precedence (fixed rules > project > person > plugin).

# Customizations shipped by a plugin (since 2026-11-22)

Asked by the person so their production stack travels in a private plugin instead of a config repo
([project operations](../decisions/project-operations.md)). `src/core/plugin-customizations.mjs`:

- Enabled plugins come from `readEnabledPlugins` (`plugin-overlaps.mjs`: user < project < local,
  `true` only), ai1 itself left out, in id order. Installed but not enabled brings nothing.
- The install folder comes from `~/.claude/plugins/installed_plugins.json` (`plugins["<id>"][]`, internal
  to Claude Code): the `project` entry whose `projectPath` is the main checkout, else the `user` one;
  among several, the latest `lastUpdated`.
- A plugin customizes only skills that take a personal customization (no scope of its own in the index),
  shown as `### From plugin <name>` after the person's, each capped at 8 KB.
- That file missing or of another shape: no plugin customizations, exit 0, and `ai1 skill-context
  --list` says it could not read it.
- Tests: `test/plugin-customizations.test.mjs` (also on the Windows CI job).
- Checked live on 2026-11-22 with a private plugin installed at user scope (`claude plugin marketplace
  add <owner>/<repo>` + `claude plugin install <name>@<name> --scope user`): `node bin/ai1 skill-context
  okf-interview-project` from the repo printed its `### From plugin <name>` section. The installed ai1
  only shows it after a release. Seen on the way: `claude plugin marketplace add` does not set
  `autoUpdate` for the new marketplace (set it in `extraKnownMarketplaces.<name>` by hand), and
  `${CLAUDE_PLUGIN_ROOT}` is expanded in a plugin's SKILL.md body, so a pack's skills can name their own
  scripts without home paths (a `reference.md` read with Read is not expanded).
Nothing is loaded before the skill runs.

- `allowed-tools: Bash("${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context *)` in the frontmatter: without
  it a clean (non-bypass) session refuses the command and the skill does not load.
- The stable launcher `${CLAUDE_PLUGIN_DATA}/bin/ai1` (see
  [plugin layout](plugin-layout.md#the-stable-ai1-launcher)), not bare `ai1` from PATH: another ai1
  earlier on PATH (an older install, a parent session) answered with its usage and exit 1, which broke
  the skill load (seen in the end-to-end test). Until v0.39 the line used
  `${CLAUDE_PLUGIN_ROOT}/bin/ai1`, which broke once an autoupdate removed the session's version folder
  (issue #1).
- `ai1 skill-context` never fails: excluded or unknown skill prints nothing; an unreadable customization
  is a note; one over 8 KB is cut with a note; a file still named `overlay.md` (before v0.38.0) is
  read, with a note to rename it (migration 5 renames it; `customization.md` wins when both exist); any other error prints nothing; exit 0 always.
- `ai1 skill-context --list [--json]`: every skill, customizable (scopes) or why not, and the
  customizations found.

# Which skills

`src/core/skill-customization-index.mjs` has one entry per skill folder; the coherence test fails
when a folder has no entry, an entry has no folder, a customizable skill lacks the permission, a
`## Fixed rules` bullet or the injection as last line, or an excluded one has them. The index is the
only list of which skills are customizable (most, for project and person; `core-setup-repo` for the
person only) and which are excluded with their reason (`core-report-issue`, `okf-validate-bundle`,
`danger-write-rule`, `core-customize-skill`); `ai1 skill-context --list` prints it.

# Kept up by the agent

Built 2026-11-19 at the person's request ("para que esté atento de crear customización si es necesario
o actualizar customización si detecta algo que podría haber salido mejor"). Until then the only path was
reactive: the footer offered to save a correction the person made.

- **First use** (`resolveSkillCustomizations` `isFirstLoad`): in a repo with `.ai1/config.json`, the first
  time this person loads a customizable skill there (`.ai1/local/state.json` `skills.<skill>.firstLoadAt`,
  written by `ai1 skill-context` after printing, best effort), the block adds a "First time this skill runs
  here" paragraph with the skill's `hints` from the index (one line each, what a project or person usually
  has to tell it; the coherence test requires them) and asks to offer saving what came up, or say nothing.
- **After use**: module `customization-check` (Stop, feature `core`, `src/core/customization-check.mjs`).
  A skill counts as used when the agent loads it (`Skill` tool_use, `input.skill: "ai1:<folder>"`) or the
  person types it (a user message with `<command-name>/ai1:<folder></command-name>`, no tool call: checked
  in a real transcript, 2026-11-19). Tool calls after the load are counted across turns (main transcript
  only, the `Skill` call itself not); at `minToolCalls` (default 3) the agent is asked once per skill and
  session to judge silently four signals (a step redone or worked around, something asked that will be the
  same next time, the person corrected the result, a customization rule made it worse) and only then to
  propose the exact rule. Waits while background agents run (like reuse-check). Never for
  excluded skills.
- **How an offer reads** (`describeCustomizationOffer`, shared by the three offers: first use, a
  correction, customization-check; asked for 2026-11-21 because a bare "¿Lo guardo en la personalización
  de storyboard-record-flow?" did not say what that skill or a customization is): two or three short lines
  in the person's language with what the skill does and that it is from the ai1 plugin, that it accepts a
  customization (for this project or the person) added to its steps, the exact rule, then the question.
- **Quiet**: `ai1 skill-context quiet <skill> [--off]` (`skills.<skill>.quiet` in `.ai1/local/state.json`).
- **Stale paths** (`findMissingPaths`): backtick spans with a `/` and no spaces, `<>*${}:`, leading `-` or
  `..` are paths; relative ones are checked against the checkout the customization came from, `~/` and
  absolute ones always; a personal customization's relative paths are not checked (they may belong to
  another repo). Missing ones are listed under the section with an offer to update it.
- /ai1:core-customize-skill updates a rule as before -> after, touching only that bullet.
- Tests: `test/customization-upkeep.test.mjs`.

# Around it

- `/ai1:core-customize-skill` writes customizations after the person approves the exact text; points data
  to its place (`/config`, `modules.*`, the recipe) and "never do X" to /ai1:danger-write-rule. A rule takes the
  form of the failure the correction shows (the table of `skills/reuse-encapsulate/test-a-skill.md`); a
  rule that did not hold gets its new wording tested before it is saved.
- [config-guard](../guards/config-guard.md) asks before any change under `.ai1/skills/`.
- `fork_opener` (`auto|vscode|desktop|terminal`, default auto; `paseo` retired in v0.40): the fork skill passes
  `--opener '${user_config.fork_opener}'` to `ai1 fork` (single quotes: unset, the literal reaches
  the CLI and means auto). See [session fork](../features/session-fork.md).
- A personal customization may carry how the person's machine runs a tool: `--open-command` for forks,
  `--claude-command` for `ai1 delegate` / `ai1 fork full`. The script it names lives in the person's own
  config; the plugin only offers the generic option and the fork skill guides the setup
  ([host tooling stays out](../decisions/host-tooling-out-of-plugin.md)).
- `/ai1:core-setup-repo` closes with one line on customization.

# Limits

- The precedence is told to the model, not enforced: a customization can still contradict a fixed rule.
- A skill's `description` cannot be customized: it loads before any injection, so a customization changes
  how a skill works, not when it triggers.
- `CLAUDE_PLUGIN_OPTION_*` reaches hooks only; the CLI gets user values from the skill text.
- Other `ai1 …` commands in briefs and skills use `ai1` from PATH, which the stable launcher now heads.
- Planned (later 0001 phases 3-4): the worktree recipe into `.ai1/skills/worktrees/`, and opening
  core-report-issue once its privacy check is in code.

# Verified

- 2026-11-09, Claude Code 2.1.319: `claude -p --plugin-dir <worktree>` in a scratch repo with a clean
  `CLAUDE_CONFIG_DIR` (no bypass), a project customization, a person customization through `XDG_CONFIG_HOME` and a
  saved `fork_opener`: proposals-write received both customizations in order with the footer;
  session-fork-conversation showed `ai1 fork host --opener 'paseo'` and the person customization;
  core-report-issue received no customization section. `npm test` green.
