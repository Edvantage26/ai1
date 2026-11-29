---
type: Decision
title: Child plugins - skills of optional groups in plugins of the same marketplace, switched on per repo
description: Why the design and storyboard skills ship in a second plugin (ai1-design), why their hooks stay in ai1 gated by that plugin, how a repo is offered it, and the rule for any later child (2026-11-28, v0.70.0).
tags: [decision, plugin, marketplace, design, storyboard, skills]
status: stable
sources:
  - id: child-plugins
    resource: src/core/child-plugins.mjs
    title: Child plugins, the gate and the settings they read
  - id: offer
    resource: src/core/child-plugin-offer.mjs
    title: child-plugin-offer
  - id: plugin-command
    resource: src/cli/plugin-command.mjs
    title: ai1 plugin enable|disable
  - id: child-manifest
    resource: plugins/ai1-design/.claude-plugin/plugin.json
    title: ai1-design manifest
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-11-29T05:02:42Z'
---

# Decision

Asked by the person on 2026-11-28: a parent plugin for every project and child plugins for kinds of
project (apps with a UI first), the parent proposing the child when it detects that kind of project.
Claude Code shows a plugin's skills per repo only for the plugin as a whole (`enabledPlugins`;
`skillOverrides` does not reach plugin skills, `paths` does not hide them: both tried, see
[plugin layout](../architecture/plugin-layout.md)), so a group of skills that only some repos need
goes in its own plugin.

- **`ai1-design`** (`plugins/ai1-design/`, same repo and marketplace, `dependencies: ["ai1"]`, the same
  version as ai1): the skills of [design](../features/design.md) and [storyboard](../features/storyboard.md),
  named `/ai1-design:<skill>`. Installed once at user scope with `false` there and `true` in the repo's
  committed `.claude/settings.json`: Claude Code's project-over-user merge loads it in that repo only.
- **Hooks stay in ai1, gated by the child.** Their modules carry `plugin: 'ai1-design'` in
  `MODULE_INDEX`; the dispatcher runs them only where the child is enabled (local over project over
  user) and installed (`installed_plugins.json`). The plugin is the one switch, for skills and hooks;
  `features.design` / `features.storyboard` still switch them off. Chosen with the person over the
  child wiring its own hooks (finding the parent's runtime in the cache, a second launcher, version
  drift) and over carrying the runtime by symlink (git on Windows checks symlinks out as text).
- **Launcher.** The child's skills inject `"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context`; in a child that
  folder is its own, so the parent's session start (and `ai1 plugin enable`) writes the launcher there
  too, running the parent's CLI with the parent's data.
- **Offer, not install.** A public plugin cannot use Claude Code's plugin suggestions (`relevance`
  needs the managed `pluginSuggestionMarketplaces`), so `child-plugin-offer` tells the agent to offer it
  at session start in a repo with a frontend, until the repo's own settings say true or false. A
  user-level `false` is never a decline: it is how enable keeps the child off elsewhere.
- **Team and person.** `ai1 plugin enable design` writes the committed settings (a frontend is a
  property of the project); `ai1 plugin disable design` writes the person's `.claude/settings.local.json`
  (a "no" is one person's).
- **Migration 6** renames `/ai1:<skill>` to `/ai1-design:<skill>` in ai1's texts, the repo's Claude Code
  settings and the person's customizations; the root docs are listed for the person.

# Rule for a later child

A group of features becomes a child only when all three hold: it protects nothing another repository
relies on (a guard decided by the edited repository, such as `foreign-repo`, stays in the parent even
if the rest of its feature moves), the repo or the session gives a signal to offer it, and it has enough
weight (about three skills and hooks or more). Discussed with the person and not built:
`ai1-multirepo` (delegation, enabled at user level, `foreign-repo` gate kept in the parent),
`ai1-llm` (once LLM evaluation grows), `ai1-research` (after the brainstorming work).

# Prior art (looked up 2026-11-29)

In Claude Code's official marketplace (anthropics/claude-plugins-official, 40+ plugins) every plugin is
self-contained: its own `hooks/hooks.json` and scripts under `${CLAUDE_PLUGIN_ROOT}`, no code shared
between plugins. The docs offer no way to share a library across plugins (a copied plugin cannot read
`../shared`); the only sharing they describe is a symlink inside the marketplace, ruled out here for
Windows. Plugin dependencies are used to call another plugin's MCP server or skills, or to install a
bundle, not to run another plugin's internals. In other ecosystems (ESLint, Grafana, VS Code) an
extension is a self-contained package that bundles what it needs. So a self-contained `ai1-design` would
carry a generated copy of the runtime; ai1 instead runs the child's hooks from the parent, since the
child cannot work without it by design. Raised with the person: keep that, or move all design code into
`plugins/ai1-design/` run by the parent, or a self-contained child with a bundled runtime copy.

# How to check

Unit: `test/child-plugins.test.mjs` (gate, offer), `test/plugin-command.test.mjs` (enable/disable with a
stand-in `claude`), `test/stable-launcher.test.mjs` (child launcher), the version sync test. End to end
(done 2026-11-28 before the merge): a bare clone of the branch served over local smart HTTP git as the
marketplace, `CLAUDE_CONFIG_DIR` at a scratch folder, three throwaway repos (two with a frontend, one
without), `claude -p --output-format stream-json --verbose` per repo to read the SessionStart hook
context and the skills the model lists, and the installed parent's `bin/ai1 plugin enable|disable design`
run with that config and `AI1_PLUGIN_ROOT` / `AI1_PLUGIN_DATA` set to the scratch cache and data folders.
Note for that run: the word `enable` as a shell argument can be refused by a worktree guard (it is a
shell builtin); pass it through a script.

# Risk accepted

The gate reads Claude Code's settings and install record, internal files: an unexpected shape means
"not enabled" and the design hooks stay silent, never an error. People who used the design skills before
v0.70.0 lose them until they accept the offer; the release notes say so.
