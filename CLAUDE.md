# CLAUDE.md

`ai1` is a **public** Claude Code plugin (and its own marketplace) that gives any repo guardrails, a
verification gate and project memory, configured per repo with `.ai1/config.json`. The spec,
decisions and roadmap live in the OKF bundle (`.ai1/okf/`); there is no PROJECT.md in this repo.

## Knowledge (OKF)

OKF v0.2. Read `.ai1/okf/index.md` first and follow the links to the relevant concepts. After a change
that affects a documented asset (contract, module, decision, roadmap), update its concept body and
`generated: { by: <agent>/<version> or human:<id>, at: <ISO 8601> }`. Add a dated `.ai1/okf/log.md` entry
only for lifecycle events (created, deprecated, superseded, regenerated, verified). Validate with the
OKF validator in `--strict` mode (`node bin/ai1 okf validate .ai1/okf --strict`).

## Rules for this repo

- **Cross-platform**: Linux, macOS and Windows. Paths with `node:path`/`os.homedir()`, no shell where Node does it, `chmod` best effort, byte-exact files as text or `binary` in `.gitattributes`; new code touching paths, files or processes gets its tests on a `windows-latest` CI job. See `.ai1/okf/decisions/principles.md`.
- **Public repo**: never commit secrets, internal hostnames, client names or Edvantage-specific
  infrastructure. Those belong in a private pack, not here.
- **Hooks**: plain Node or POSIX shell, no npm dependencies, no network calls. A system tool (`git`)
  only when optional, with a timeout, failing open when missing, and telling the person once
  when that turns a check off. Per-tool-call hooks stay in milliseconds; heavy work goes to the CLI.
  Skill scripts are Node too (`ai1` subcommands), dependencies vendored in `vendor/`; no second
  language. Fail open on internal errors; fail closed only on matched production writes. See
  `.ai1/okf/decisions/principles.md`.
- **Never grant the agent git permissions** (commit/push) from the plugin.
- Every module ships with tests; run `npm test` and `claude plugin validate .` before committing.
- Adding a module: one file (with its `feature`), one line in `src/core/module-index.mjs`, its entry in the schema, its description and origin in `src/core/readme-index.mjs` (then `npm run readme-tables` for the Hooks tables of `docs/reference.md`).
- Skills live in `skills/<module>-<action>/`: Claude Code names a plugin skill by its folder. The OKF toolkit (`skills/okf-*`, `src/okf/okf-{validate,init,visualize}.mjs`, `vendor/`) is ours now (see `.ai1/okf/packs/okf-pack.md`); keep `THIRD-PARTY.md` in sync.
- Designing a new skill or reviewing how the skills fit: the project skill `ai1-skill-design` (route, neighbours, fit map).
- Adding a skill: its entry in `src/core/skill-customization-index.mjs` (customizable, with its scopes and `hints`, or not and why); a customizable one gets the `allowed-tools` permission, a `## Fixed rules` section and the `skill-context` injection as last line (the coherence test checks it; see `.ai1/okf/architecture/skill-customization.md`). Also its origin in `src/core/readme-index.mjs` (written in ai1, imported from or based on which projects), then `npm run readme-tables` to refresh the Skills tables of the README (a test fails when it is out of date).
- **Provenance**: whenever code, text or an idea from another project enters ai1 (in a new or an existing skill or hook, rules, `vendor/`), record where it came from in the same change: `importedFrom` / `basedOn` of its entry in `src/core/readme-index.mjs` + `npm run readme-tables`; anything copied also in `THIRD-PARTY.md` with its license (and `licenses/`); neither a skill nor a hook, in the README's Credits; the review behind it in `.ai1/okf/decisions/prior-art.md`. Tests only catch a missing entry, not a missing origin.
- A release bumps the version in `.claude-plugin/plugin.json`, every child plugin's `plugins/<child>/.claude-plugin/plugin.json`, `marketplace.json`, `package.json` and the status line of `.ai1/okf/overview.md` (a test checks they match), then a `vX.Y.Z` tag.
- Child plugins (`plugins/<child>/`, today `ai1-design`) hold only skills; their hook modules stay in `src/` marked `plugin: '<child>'` in `src/core/module-index.mjs` and run only where the child is enabled. A child's features are in `CHILD_PLUGINS` (`src/core/child-plugins.mjs`); see `.ai1/okf/decisions/child-plugins.md`.
- README describes only what exists; anything not built yet is marked *planned*. It stays short (what, install, try it, why, one line per feature, skills, FAQ); every detail goes in `docs/reference.md`. No old names, renames or migration history (`jig`, "called X until vN"): that history lives in the bundle.

## Layout

- `.claude-plugin/` manifests · `hooks/hooks.json` wiring · `plugins/ai1-design/` child plugin (design and storyboard skills) + `ai1 plugin` (`src/cli/plugin-command.mjs`)
- `bin/ai1-hook.mjs` entry point · `bin/ai1` CLI · `src/core/` runtime · `src/context/`, `src/okf/`, `src/guards/` modules
- `skills/core-setup-repo/` `/ai1:core-setup-repo` · `skills/core-report-issue/` + `ai1 issue` (`src/cli/issue-command.mjs`) · `skills/worktrees-plan-recipe/` `/ai1:worktrees-plan-recipe` (engine in `src/worktrees/`) · `skills/session-fork-conversation/` + `ai1 fork` (`src/session/`) · `plugins/ai1-design/skills/storyboard-record-flow/` + `ai1 storyboard` (`src/storyboard/`) · `skills/reuse-encapsulate/` + `ai1 reuse` (`src/reuse/`) · `skills/messages-draft-message/` + `ai1 contacts` (`src/messages/`) · `ai1 maintain` + `maintenance-reminder` (`src/maintenance/`) · `.ai1/local/` and `ai1 keys|local` (`src/core/person-*.mjs`) · `skills/okf-*/` + `ai1 okf` (`src/okf/`) `vendor/` OKF toolkit
- `schema/`, `templates/` the .ai1/config.json contract · `test/` node:test suite
