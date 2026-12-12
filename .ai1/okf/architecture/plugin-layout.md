---
type: Architecture
title: Plugin layout and distribution
description: ai1 is a Claude Code plugin and its own marketplace in the same repo.
tags: [plugin, marketplace, distribution]
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-12T17:46:30Z'
---

# Layout

```
.claude-plugin/plugin.json        manifest (name, version; skills/ found by default)
.claude-plugin/marketplace.json   marketplace "ai1" with one plugin, source "./"
hooks/hooks.json                  every event -> node bin/ai1-hook.mjs <Event>
bin/ai1-hook.mjs  bin/ai1         hook entry point and the CLI (on the Bash PATH)
src/                              core runtime and one folder per feature
skills/<module>-<action>/         every skill, OKF ones included
vendor/js-yaml/                   js-yaml for the OKF validator and viewer (`ai1 okf ...`)
schema/  templates/config.json    the per-repo contract
```

# Skill names

Every skill is `/ai1:<module>-<what it does>` so its owner and purpose read from the name
(`core-setup-repo`, `later-write`, `session-fork-conversation`); the folders under `skills/` are the
list, and each feature concept names its own skills. The OKF ones come from the OKF pack
([OKF toolkit](../packs/okf-pack.md)), except `okf-tidy-claude-md`, written in ai1. Claude Code
has no nested skill names, so the module is a prefix; it names a plugin skill by its folder, so
the folder carries the full name. Each description starts with its module.

# Which skills the agent sees

Claude Code lists every installed plugin skill (name and description) to the agent in every session,
in every repo. The description is how the agent picks a skill, and each one costs context everywhere,
so descriptions say what the skill is for and its trigger phrases; how it works lives in its body
(trimmed 2026-11-13, from about 1,400 to 1,100 words in all). The exclusion text in `later-write`
stays on purpose ([later](../features/later.md)).

In a repo with ai1, the skills of a **disabled feature** leave the agent's list but stay callable by
the person: `skillOverrides["ai1:<skill>"] = "user-invocable-only"` in the committed
`.claude/settings.json` (`src/core/skill-visibility.mjs`). Skills of an always-on feature (`core-*`)
or of no feature (`session-*`) are always listed. `ai1 init` writes it from the chosen features
([init](../features/init.md)); migration 3 does it once in repos set up before
([migrations](migrations.md)); the session `brief` says so when `features` was edited by hand and the
two no longer match. ai1 touches only `ai1:` keys, removes only its own `user-invocable-only` and
leaves a person's `off` alone. A repo without ai1 set up still lists every skill.

**It does not work (checked 2026-11-23).** Claude Code's docs say "Plugin skills are not affected by
`skillOverrides`", and a live check agrees: in a repo whose `.claude/settings.json` sets four `ai1:` skills
to `user-invocable-only`, `claude -p "/skill-doctor"` run there still lists them with their full
description (e.g. `ai1:later-write` ~320 tokens). The mechanism was built from the source read above and
never tried in a session; it has saved no context since v0.34. `skillOverrides` works only for personal
and project skills; a plugin is enabled or disabled whole. Whether to drop `skill-visibility` or find
another way is open. How to check: `/skill-doctor` (or `claude -p "/skill-doctor"`) in the repo.

What does work, checked the same day with `claude -p "/skill-doctor"` in a scratch repo (Claude Code
2.1.319): `"enabledPlugins": { "<plugin>": false }` in the repo's `.claude/settings.json` or
`.claude/settings.local.json` removes that plugin's skills from the listing (a user-scope plugin is
switched off per repo; `ai1@ai1: false` removed all ~30 ai1 skills). So per-repo visibility is possible
per **plugin**, not per skill. Ways open for ai1, none chosen: split the skills of optional features into
plugins of the same marketplace that a repo switches off; skills
whose use is tied to files (design, storyboard) with a `paths` frontmatter (tried on 2026-11-28: no
effect on a plugin skill's listing, see below); fewer or shorter skill descriptions. Upstream requests to make
`skillOverrides` reach plugin skills: anthropics/claude-code issues 14920, 81047, 88302, 98220.

What Claude Code offers for a split, read in its docs on 2026-11-28 (code.claude.com/docs/en/plugins:
`dependencies`, `loading`, `relevance`, `host-marketplace`; tried the same day, see below):
- **Dependencies**: a child plugin lists `"dependencies": ["ai1"]` in its `plugin.json`; installing it
  installs the parent from the same marketplace (v2.1.196+). A version range resolves against
  `<plugin>--v<version>` git tags, so an unconstrained entry fits our `vX` tags.
- **Per-repo switch**: `enabledPlugins` merges key by key, project over user: a plugin installed at
  user scope with `false` in `~/.claude/settings.json` loads in a repo whose `.claude/settings.json`
  says `true`.
- **Suggesting a plugin**: the `relevance` block of a marketplace entry (cwd, filesRead, manifestDeps
  signals) only shows suggestions for marketplaces in the managed setting
  `pluginSuggestionMarketplaces`, so a public plugin cannot rely on it; the offer has to come from
  ai1's own session start.
- **Shared code**: a symlink from one plugin to another part of the same marketplace is replaced by a
  copy at install, so a child can carry the hook runtime (`src/core`) and own its hooks; components
  outside the plugin directory are otherwise rejected.

Raised with the person the same day: each hook in the plugin of its feature (the plugin becomes the
switch, no second one in `.ai1/config.json`), common startup and guards that must combine decisions
(danger, protected branch, worktrees, verify gate) in the parent. Nothing decided.

Tried on 2026-11-28 (Claude Code 2.1.319) with a scratch marketplace served over local smart HTTP git
(the cache copy only happens for git sources; a local-path marketplace loads in place), a parent and a
child, `CLAUDE_CONFIG_DIR` pointing at a scratch folder and `claude -p` sessions:
- Installing the child at user scope installed the parent (`+ 1 dependency`), both enabled.
- The child's symlink to the parent's `shared/` arrived in the cache as a real folder; the child's hooks
  imported it from their own `CLAUDE_PLUGIN_ROOT`.
- Child `false` in user settings, `true` in one repo's `.claude/settings.json`: `claude plugin list` and
  a real session in that repo loaded its skills and hooks; another repo had only the parent's.
- A child skill with `paths: "**/*.tsx"` was listed to the model in a repo without any `.tsx`, and
  invoked by name: `paths` does not hide a plugin skill, so it is ruled out for visibility.
- Both plugins blocking at Stop: both reasons reached the agent in the same round, it answered both
  in one turn, the next Stop came with `stop_hook_active: true` and both let it stop. No loop.
- After a new marketplace commit, `claude plugin update` moved each plugin to the commit's version and
  the child's copy carried the new runtime. Updates are per plugin, so with a `version` in
  `plugin.json` parent and child bump together (as the version sync already does for ai1).
- Not covered: installing a child mid-session and `/reload-plugins` (interactive only), the workspace
  trust dialog (sessions in `-p`).
- Ruled out for ai1 after the trial: the symlink. A marketplace is a git clone, and git on Windows checks
  symlinks out as plain text files unless `core.symlinks` is on, so a child carrying the runtime through
  a symlink would break there. Without it, a child either runs the parent's installed runtime (found in
  the cache by version) or keeps its hooks in the parent, gated by the child's `enabledPlugins` value
  (the pilot's design, built and then reverted: see below).
How to repeat it: a bare repo served by `git http-backend` behind a small Node HTTP server (`file://`
and `git://` marketplace sources are refused, dumb HTTP fails on shallow clone), the session launched
with the token in the environment (`CLAUDE_CODE_OAUTH_TOKEN`), since a scratch config holds no login.
Children discussed: `ai1-design` (design and storyboard skills and hooks; enabled per repo, offered
when a frontend is detected) and `ai1-multirepo` (delegate skill, `delegate-report`,
`foreign-repo-context`/`-upkeep`, later cross-repo planning; enabled at user level, since working
across repos is the person's way of working, offered on `related` entries or the first read of a file
of another repository). `foreign-repo` stays in the parent: the target repository decides it and
expects it whatever the launch repo has installed. Rule raised for any child: it protects nothing
another repo relies on, the repo or session gives a signal to offer it, and it has enough weight.
`paths` compared: cheaper, but only for file-bound skills; ruled out by the trial above.
Refined with the person: the parent keeps only the gate of `foreign-repo` (before an edit, a file of
another repository with ai1 and no `ai1-multirepo` active: refuse, offering to install it and run
`/reload-plugins`, or to work from a session there); with the child active the parent steps aside and
the child decides (delegation, hot edits with the target's guards, its bundle, cross-repo planning).
A child installed mid-session loads its hooks only after `/reload-plugins` (docs; not tried).

**Pilot built, then reverted (2026-11-28/29, not released).** `ai1-design` was built that way: the three
design and storyboard skills in `plugins/ai1-design/` (`/ai1-design:<skill>`), their hooks kept in ai1
and run only where the child is enabled and installed, a launcher written into the child's data folder
for its skills' `skill-context` injection, `child-plugin-offer` at session start in repos with a frontend,
`ai1 plugin enable|disable design`, migration 6 for the renamed skills. Tests green and verified end to
end in a scratch marketplace (served over local smart HTTP git, `CLAUDE_CONFIG_DIR` scratch, `claude -p`
sessions). Reverted with the person before the release because the gain is small (3 of 23 skills, about
450 tokens per session in repos without a UI; the hooks were already silent there) against a second
plugin, a gate, a second launcher, an offer, a CLI, a migration, renamed skills and an install step per
person; and because the child is not independent: its hooks and skills run half of `src/` (config,
session state and base, the bundle, worktrees, `ai1 storyboard`, `ai1 brand`), so splitting hides
skills without separating code. Prior art the same day: in Claude Code's official marketplace every
plugin is self-contained (own `hooks/hooks.json`, no code shared between plugins; the docs offer no
shared library besides symlinks), and other ecosystems bundle what an extension needs. The whole work,
with its tests and the decision text, is kept in the branch `archive/child-plugin-design` to resume it
if optional skills grow (more groups, or third-party packs). Cheaper meanwhile: shorter skill
descriptions.

`skillOverrides` (read in the Claude Code 2.1.319 source on 2026-11-13; for plugin skills it has no
effect, see above): a settings field, values `on`, `name-only` (listed without description),
`user-invocable-only` (hidden from the model, `/name` kept), `off` (hidden from both); matched against
the skill's full name (`ai1:later-write`) and its aliases.

Why the listing matters (Claude Code docs, read 2026-11-22): the skill listing has a budget of 1% of the
model's context window (`skillListingBudgetFraction`, or `SLASH_COMMAND_TOOL_CHAR_BUDGET` in characters);
when it overflows, every name stays but descriptions are dropped **starting with the least-invoked skills**,
and each description plus `when_to_use` is capped at 1,536 characters (`skillListingMaxDescChars`). So a
rarely used skill is the first to become unfindable; `/doctor` estimates the listing's cost and
`/skill-doctor` shows each skill's cost and use. Every skill ai1 ships competes for that budget with the
person's own and the ones synced from claude.ai: hiding skills of features a repo turned off, and keeping
descriptions short with the use case first, is what keeps ai1's own skills findable.

# What ai1 writes in a repo

All under `.ai1/` (constants in `src/core/config.mjs`): `config.json` (the
[contract](harness-contract.md)), `okf/` (the bundle, a fixed path since v0.16.0), `later/` (called `rfc/` until v0.17 and `proposals/` until v0.24) and `work/`, which ignores
itself with its own `.gitignore`. `.ai1/skills/<feature>/customization.md` holds the project's skill customizations
([skill customization](skill-customization.md)). Outside it only `.claude/settings.json` (Claude Code reads it
there), the worktree recipe `.claude/skills/worktree/` (must be a project skill) and session state
in `${CLAUDE_PLUGIN_DATA}` or `~/.cache/ai1`.

`ai1 init` first migrates the layout of the former name `jig` (`.claude/jig.json`, `.okf/`,
`docs/rfc/` when the rfc feature was on, `.jig/work/`, `jig@jig` in settings), and a bundle at the
path of the retired `knowledge` setting, with `git mv`,
and `.ai1/rfc/` of ai1 before v0.18.0 or `.ai1/proposals/` before v0.25.0 (renamed to later, see the
[later feature](../features/later.md)), rewriting links inside the moved bundle and later entries; it refuses if a target exists
(`src/cli/legacy-migration.mjs`). A session in an old layout is told to run `/ai1:core-setup-repo`.

`CLAUDE.md` at the root is for developing ai1; Claude Code does not load it as plugin context
(`claude plugin validate .` warns about it, which is expected).

# Install

- Per user: `/plugin marketplace add Edvantage26/ai1` then `/plugin install ai1@ai1`.
- Per project (offered to whoever clones): commit `extraKnownMarketplaces` (github source
  `Edvantage26/ai1`) and `enabledPlugins: {"ai1@ai1": true}` in the project's `.claude/settings.json`.
- One install per machine is enough: a user-scope install serves every repo whose committed settings
  enable the plugin. A project-scope entry next to it is not what runs (see below); without a user
  install, the project-scope copy is the one that runs and it does fall behind.
- Updates are not automatic for a third-party marketplace: `autoUpdate: true` under
  `extraKnownMarketplaces.ai1` works only in **user** settings (Claude Code ignores it in project or local
  settings and copies it to `known_marketplaces.json` at session start); otherwise `claude plugin update`.
- `claude plugin uninstall ai1@ai1 --scope project` also empties `enabledPlugins` in the repo's committed
  `.claude/settings.json`: restore that file (`git checkout -- .claude/settings.json`) afterwards.
- Claude Code registers a **project-scope** install by itself at session start in a repo whose committed
  settings enable the plugin, pinned to the version current at that moment, and the user install's
  `autoUpdate` does not move it. Seen on 2026-11-14: nine repos of one machine held project entries from
  0.30.2 to 0.36.0 (one for a worktree long gone) next to a user install on the latest. Cleanup that keeps
  the committed settings: back up `~/.claude/plugins/installed_plugins.json`, drop the `ai1@ai1` entries
  with `scope: project`, check `claude plugin list`; old folders under
  `~/.claude/plugins/cache/ai1/ai1/<version>/` can go once no session runs from them (a running session
  keeps executing the hooks of the version it started w- With a user install, those pinned project entries are **inert**: tested 2026-11-22 with a repo whose
  project entry pointed at 0.46.0, a `claude -p --debug` session ran the hooks from the user install
  (0.58.0) and the entry stayed at 0.46.0. They only clutter `claude plugin list` and keep old cache
  folders referenced; cleaning them is optional housekeeping, not a fix. They keep appearing (22 on
  one machine on 2026-11-22, many for worktrees under `.claude/worktrees/` that no longer exist), so a
  check that nags about them was considered and dropped: it would warn every developer about
  something that does not change what runs. On 2026-12-07 they misled a retro (21 entries, 0.62.3 to
  0.83.0, read as "these repos run old hooks"): the version a repo ran is the one in the decision log
  (`version` of each line since 0.84.0, `ai1 log --by-version`), never `claude plugin list`.
ketplace was removed or archived (its entry and its `cache/<marketplace>/` folder).

# The stable ai1 launcher

Claude Code fixes `${CLAUDE_PLUGIN_ROOT}` and puts the plugin's `bin/` on PATH when a session starts.
An autoupdate removes the old `~/.claude/plugins/cache/ai1/ai1/<version>/` folder even while sessions
still point at it (seen 2026-11-14, 0.36.0 -> 0.38.0, issue #1), so skill injections and every `ai1 …`
in Bash failed with "No such file" or "command not found".

At SessionStart, in every repo, `bin/ai1-hook.mjs` runs `installStableLauncher`
(`src/core/stable-launcher.mjs`):

- it writes `${CLAUDE_PLUGIN_DATA}/bin/ai1` (POSIX sh; the data folder survives updates) when its text
  changes, write then rename;
- it appends `export AI1_PLUGIN_ROOT=<root>` and `export PATH=<data>/bin:"$PATH"` once to
  `CLAUDE_ENV_FILE`, which Claude Code sources before every Bash command.

The launcher runs `node <root>/bin/ai1` with the first root that still has `bin/ai1`:
`$AI1_PLUGIN_ROOT` (this session's version), the root that wrote it (the last session started), else
the highest `X.Y.Z` folder next to it in the cache (never for a `--plugin-dir` root). With none left it
exits 127 with a message. It also exports `AI1_PLUGIN_DATA` (its own data folder) to the CLI: the
session's Bash has no `CLAUDE_PLUGIN_DATA`, and `resolveStateDirectory` (`src/core/session-state.mjs`)
falls back to that variable, so session state the CLI writes (`ai1 delegate allow`, one-time allows)
lands in `<data>/state/` where the hooks read it, not in `~/.cache/ai1` (issue #2). Skills call
`"${CLAUDE_PLUGIN_DATA}/bin/ai1"`. Hooks keep `${CLAUDE_PLUGIN_ROOT}`: Claude Code runs them and ai1
cannot redirect them. Tests: `test/stable-launcher.test.mjs`.

Running the session's own version keeps hooks and CLI consistent, but a conversation left open for days
keeps an old ai1 (old folders stay in the cache). Since 2026-12-12 the commands that write the bundle
(`ai1 okf project init`, `question add|assume|answer`, `request add|done|cancel`) print a warning to
stderr when a newer `X.Y.Z` with `bin/ai1` sits next to the running version
(`findNewerInstalledVersion`): what they write uses the older format, and the conversation should be
restarted. They still write (fail open). Seen the same day: a conversation started with 0.70.1 wrote the
removed `requirements/` layout ([okf limits](../features/okf.md#limits)).

# Versioning

`plugin.json` and `marketplace.json` versions move together; releases are git tags. Validate with
`claude plugin validate .` before tagging.

Release steps (the project skill `release`, `.claude/skills/release/SKILL.md`, walks them; since
2026-12-05 `npm run release -- X.Y.Z` (`scripts/release.mjs`) does the bump and `npm run release -- --scan`
the private-text scan below): bump the version in `plugin.json`, `marketplace.json`, `package.json` and the
[overview](../overview.md) status (the README shows the latest tag through its release badge); `npm test`, `claude plugin validate .` and the
OKF validator; commit, lightweight tag `vX.Y.Z` (every tag so far is lightweight, no GitHub release), push `main` and the tag. Then
`claude plugin marketplace update ai1` and `claude plugin update ai1@ai1 --scope user` (and
`--scope project` per repo that installs it), and restart Claude Code: a running session keeps the
hooks it started with.
Run from inside this repo, `claude plugin update ai1@ai1` without `--scope` updates only the project
install of this repo; the user install, used by every other repo, stays on the old version (seen on
2026-11-09 with v0.26.0). Check with `claude plugin list`.

Before tagging, check that nothing private reached the public repo (rule in CLAUDE.md; `npm run release -- --scan` runs the generic patterns plus the person's own in the ignored `.ai1/local/release-private-patterns.txt`): `git grep -n -i -E`
over machine paths (`/home/`), personal tooling (sync mounts, password managers, task trackers), internal
hostnames, IPs and client names, plus a read of every hit outside `THIRD-PARTY.md`. Expected hits are
generic: a product named as an example, the retired `paseo` fork opener value (only a note), the author in
`plugin.json`/`LICENSE`. Done for v0.27.0 on 2026-11-09: clean.

After the push, check CI (`gh run list --repo Edvantage26/ai1 --limit 1`, then `gh run view <id>` for
the failing job's log): a red `main` is not seen otherwise. Seen on 2026-11-18 (v0.49.0): CI had been
red since v0.45 for two reasons unrelated to those releases - the runner had no git identity, so the
worktree tests that commit and rebase failed (now a CI step sets one), and a test used
`import.meta.dirname`, which needs Node 20.11 while the matrix runs Node 18 (use
`fileURLToPath(new URL(..., import.meta.url))`). The `test-windows` job runs only the cross-platform
test files ([principles](../decisions/principles.md)).
Seen again on 2026-11-22 (v0.61.0): `test-windows` had been red since v0.57 because the sealed test
fixture was checked out with CRLF (no `.gitattributes`); `test/fixtures/person-seal/* -text` fixed it.
A byte-exact fixture goes in `.gitattributes` when it is added. Check every release's CI: four releases
went out red unnoticed.

To check a release end to end, run a fresh session on a throwaway clone with its remote removed
(`git clone` into `/tmp`, `git remote remove origin`): a Paseo agent in the mode to test, with a task
that used to trigger the behaviour, then read its transcript and its entries in the decision log
(`ai1 log --all`, or the session's lines in the state `decisions-*.jsonl`). `claude -p` works too
while its OAuth session is valid.

# What a project can change in a plugin skill

Checked against the Claude Code docs (plugins reference, skills) on 2026-11-09:

- A plugin skill runs from the user's cache (`~/.claude/plugins/cache/ai1/ai1/<version>/`, one
  folder per version, replaced on update; `installed_plugins.json` records which version each scope
  uses). Edits there are lost, and nothing in it is per repo.
- A project cannot replace or extend a plugin skill: a project skill with the same name loads beside
  it (the plugin one is namespaced), and `skillOverrides` in settings only changes visibility
  (`off`, `name-only`, `user-invocable-only`).
- `userConfig` values are per user (`pluginConfigs` in settings, sensitive ones in the keychain).
  They reach skill and agent bodies as `${user_config.KEY}` (non-sensitive only), exec-form hook
  `args`, MCP and LSP config, and every hook as `CLAUDE_PLUGIN_OPTION_<KEY>`; a `string` with
  `options` shows as a picker in `/config`.
- A skill body can inject a command's output at load time with `` !`command` `` (or a ```` ```! ````
  block), run once; `disableSkillShellExecution` turns it off. `${CLAUDE_PROJECT_DIR}`,
  `${CLAUDE_SKILL_DIR}`, `${CLAUDE_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_DATA}` are substituted in the
  body; none of them reaches subagents a skill dispatches.
- `${CLAUDE_PLUGIN_DATA}` (`~/.claude/plugins/data/<id>/`) survives updates but is deleted on
  uninstall, so it does not suit user preferences.
- Measured: starting `node bin/ai1` takes about 175 ms.
- Tested on Claude Code 2.1.319 with a throwaway plugin (2026-11-09):
  - `` !`…` `` in a plugin skill runs in the session's directory (the project); `${CLAUDE_PROJECT_DIR}`
    and `${CLAUDE_SKILL_DIR}` are substituted in the body but are not environment variables of the
    command. The plugin's `bin/` is on its PATH.
  - Without bypass permissions, a plugin `bin/` command in `!` needs approval and the whole skill
    fails to load ("requires approval"); `allowed-tools: Bash(<command> *)` in the skill frontmatter
    pre-approves it. `pwd` and `cat` ran without it.
  - `${user_config.KEY}` is substituted only when a value is saved; the manifest `default` is not
    applied and the literal `${user_config.KEY}` stays. Saved values live at
    `pluginConfigs["<plugin>@<marketplace>"].options.<key>` (the docs omit `.options`), read from user,
    `--settings` or managed settings; a `--plugin-dir` plugin is `<plugin>@inline`.
  - `CLAUDE_PLUGIN_OPTION_<KEY>` reaches hooks only, not commands run through the Bash tool.
- Plugin agents, from the subagents docs (2026-11-14; not yet run, see below):
  - They keep `tools`, `disallowedTools` and `model`; `hooks`, `mcpServers` and `permissionMode` are
    ignored, so a plugin agent cannot bring its own MCP server (a browser, for instance).
  - `tools: mcp__<server>__*` allows a whole MCP server; if no entry resolves, the agent does not
    launch. MCP server names differ per install (`playwright`, `playwright-rec`,
    `plugin_playwright_playwright`...), so an allowlist cannot cover "whatever browser the person has".
  - `disallowedTools` (built-ins only: Read, Grep, Glob, Bash, Edit, Write, NotebookEdit, LSP, WebFetch,
    WebSearch, Agent, Skill) works whatever the browser server is called, but keeps every other MCP
    server of the session, and a new built-in tool gets through. Neither form removes
    `browser_evaluate` / `browser_run_code_unsafe` without naming them per server.
  - Weighed for the usability user-agent ([design](../features/design.md)): kept as a general-purpose
    subagent with its brief; a named agent only closes repo access, not page source.
  - To try an agent: agents are not hot-loaded (a file added to `~/.claude/agents/` mid-session is
    "not found"); start a new session with `claude --plugin-dir <plugin>`. A nested `claude -p` needs
    the CLI's own login and fails with "OAuth session expired" when it has lapsed.
  - How to redo it: a plugin folder with `.claude-plugin/plugin.json` (a `userConfig` field) and one
    skill whose body echoes `` !`pwd` ``, `${CLAUDE_PROJECT_DIR}`, `${user_config.KEY}` and a `bin/`
    command; run `claude -p --plugin-dir <plugin> "/<plugin>:<skill>" < /dev/null` from a scratch
    repo with `CLAUDE_CONFIG_DIR` pointing to a clean folder whose `settings.json` holds
    `pluginConfigs` (authenticate with a token in the environment, since that folder has no login).

So per-repo behaviour has to live in the repo (`.ai1/`, or a project skill as the worktree recipe
does) and be read by the plugin skill or the CLI; per-person behaviour fits `userConfig`. ai1 does
both: see [skill customization](skill-customization.md).

# Dogfooding

This repo enables ai1 like any other repo (`.ai1/config.json` + `.claude/settings.json`), so its
sessions run the **published** version from `~/.claude/plugins/cache/ai1/ai1/<version>/`, not the
working tree: a change here is not active until it is released and the plugin updated. To try
unreleased hooks or skills, start a session with `claude --plugin-dir <path to this repo>`.
