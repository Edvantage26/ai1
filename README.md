<div align="center">

# ai1

**All in one for your coding agent: guardrails, verification and project memory, set up per repo.**

[![Release](https://img.shields.io/github/v/tag/Edvantage26/ai1?label=release&color=black)](https://github.com/Edvantage26/ai1/tags)
[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude_Code-plugin-black.svg)](https://docs.claude.com/en/docs/claude-code/plugins)

</div>

ai1 is a Claude Code plugin that gives your agent one harness instead of a pile of loose skills and
hooks. It **guards** the repo (no destroyed work, no switched-off checks), makes the agent **prove**
its work before it says "done", and **remembers** what it learns in the repo, not in a chat that
disappears. You turn it on per repo, and each repo describes itself in one file, `.ai1/config.json`.

## Install

```text
/plugin marketplace add Edvantage26/ai1
/plugin install ai1@ai1
```

Requires **Node 18+**. Nothing else: no `npm install`, no network calls from the hooks.

## Try it

Open a repo and run:

```text
/ai1:core-setup-repo
```

It reads the project, finds your test command, shows every feature (all on by default) and asks
which ones you want off here. It writes `.ai1/config.json` and `.claude/settings.json`, so ai1 is on
for everyone who opens the repo. It commits nothing: review and commit those two files yourself.

From then on, just work as usual. You will notice ai1 when it matters:

```text
You:    the export button breaks with empty lists, fix it
Agent:  Size: quick, because it is one clear bug.            ← sizing
        Working in the worktree fix-empty-export.             ← worktrees
        ...edits, runs npm test...
        (tries to say "done" before the tests pass)
ai1:    code changed after the last passing `npm test`.       ← verify
Agent:  ...fixes the test, npm test green...
ai1:    you changed src/export.ts; update its concept.        ← okf (project memory)
Agent:  Done: fixed, tested, knowledge updated, merged.
```

## Why

Agents are good at writing code and bad at three things:

1. **Remembering.** Every session starts from zero, so they guess, and a plausible guess is worse
   than an obvious error.
2. **Respecting rules.** A rule written in `CLAUDE.md` is a suggestion; the agent can forget it
   mid-session.
3. **Proving they are done.** "It should work now" is not evidence.

ai1 turns the rules that matter into hooks that run every time, and keeps the project's knowledge
in the repo where the next session reads it.

## What you get

Every feature is on unless your repo switches it off (`"features": { "storyboard": false }`).

| Feature | What it does for you |
|---|---|
| `okf` | **Project memory.** Knowledge lives in the repo as an [OKF](https://github.com/GoogleCloudPlatform/knowledge-catalog/tree/main/okf) bundle (`.ai1/okf/`); the agent is pointed to the right concept for each message and file, and asked to update it after changing things. It also keeps what the project is for, its scope, how it runs in production and the open questions, asking you only what the repo does not say. |
| `verify` | **No "done" without proof.** The agent cannot finish while code changed after the last passing test run; weakening or deleting tests asks you first. |
| `test` | **Tested as people use it, before it ships.** What a change needs tested (fast level always, costly ones only for the flows it touches, with their cost), scenarios by a QA agent that never reads the code, and proof that a fix's test catches the bug. |
| `danger` | **Guardrails.** Confirms or refuses `rm -rf`, force pushes, `DROP TABLE`...; the agent cannot switch its own guards off; your repo's own rules ("use pnpm", "never edit `generated/`"), also checked on every commit for anyone when you mark them. |
| `sizing` | **The right amount of process.** Each task is sized quick, plan or deep; deep work gets a design you approve before any code, also across several repos (joint plans). |
| `worktrees` | **One worktree per change**, made the way your repo needs (env files, install, ports), merged when the checks pass. |
| `craft` | **Orderly code.** The minimum change, reuse before writing, refactors proposed instead of sneaked in. |
| `design` | **No generic AI look.** 35 design checks on every edited UI file, your client's brand gathered before designing, usability reviews as your users would try it. |
| `storyboard` | **See a UI change without running it.** Steps and screenshots of the flow, before vs after, as a page and a PDF. |
| `later` | **Ideas parked, not lost.** Large changes not decided yet, noted down when you ask and recalled when they come up. |
| `reuse` | **Work that repeats becomes a tool.** Repeated work in a repo is proposed as a rule, script or skill. |
| `delegate` | **Each repo keeps its rules.** An edit to another repo is made by a session started there, or, when small and that repo allows it, from here under its own guards; an approved plan carries the pushes and deploys you granted to each part. |
| `messages` | **Messages to the project's contacts**, with who they are and your tone with each one. |
| `ideas` | **Brainstorming grounded in research**: problems, innovation or architecture, with how others did it and papers when the topic needs them. |
| `maintenance` | **Upkeep for maintainers only**: knowledge bundle health, stale entries, CLAUDE.md drift. |

And outside any repo: **your own Claude Code config on every machine.** Your global CLAUDE.md, user skills,
settings and ai1 customizations kept in a private repo that ai1 commits at the end of each session and copies
into place on any OS (`/ai1:core-setup-config`, `ai1 config`).

Every feature in detail, with its commands and options: [docs/reference.md](docs/reference.md#features).

## Skills

ai1's skills are named `/ai1:<feature>-<what it does>`. The agent offers each one when it applies;
you can also call them yourself. Where each one comes from: written in ai1, imported from another
project (licenses in [THIRD-PARTY.md](THIRD-PARTY.md)) or based on another project's ideas or method
(no code copied). The hooks behind the features, with their origin too: [docs/reference.md](docs/reference.md#hooks).

<!-- skills:start (generated by npm run readme-tables, do not edit) -->
### ai1 itself

| Skill | What it does | Origin |
|---|---|---|
| `/ai1:core-customize-skill` | Customize how an ai1 skill works for this project or only for the person. | Based on [Superpowers](https://github.com/obra/superpowers) (`writing-skills`: watch the agent fail without the text first, the form of a rule follows the failure, a description says only when) |
| `/ai1:core-report-issue` | Report a problem with ai1 itself (a hook that blocks or misfires, a skill or `ai1` command that fails, a missing feature) as an issue on the public Edvantage26/ai1 repository. | Written in ai1 |
| `/ai1:core-setup-config` | Set up the person's config repo, so their Claude Code config (global CLAUDE.md, settings, user skills, ai1 customizations and stack) is kept in a private git repo that ai1 syncs on every machine and commits by itself. | Based on [chezmoi](https://www.chezmoi.io/) (copies by default, symlinks only on request), [dotclaude](https://github.com/daniel7an/dotclaude) (settings merged by keys, credentials and caches left out), [doug.is](https://www.doug.is/writing/about/development/syncing-claude-code-across-multiple-machines) (what belongs to one machine kept apart) |
| `/ai1:core-setup-repo` | Set up ai1 in the current repository, or switch ai1 features off or back on. | Written in ai1 |

### Project knowledge and contacts

| Skill | What it does | Origin |
|---|---|---|
| `/ai1:okf-interview-project` | Interview the person about the project (purpose, users, scope and what is out, constraints, technical vision, how it runs and ships, who decides), inferring first from the repo and asking only what is left, and keep the answers and open questions in the knowledge bundle. | Based on [Spec Kit](https://github.com/github/spec-kit) (`/speckit.clarify`: coverage per category, questions ranked by impact x uncertainty, capped, each with a recommended answer), [GSD](https://github.com/glittercowboy/get-shit-done) (`/gsd:new-project`: open questioning, and what is out of scope kept with its reason), [Kiro](https://kiro.dev/docs/steering/) (steering files inferred from the codebase) |
| `/ai1:okf-maintain-knowledge` | Author, maintain, and consume Open Knowledge Format (OKF) knowledge bundles. | Imported from [okf-skills](https://github.com/scaccogatto/okf-skills) (MIT; the skill, with the OKF v0.2 spec by Google LLC, Apache 2.0) |
| `/ai1:okf-tidy-claude-md` | Tidy the repo's CLAUDE.md against its OKF bundle: keep only what the agent needs every session and move the rest of its knowledge into concepts. | Written in ai1 |
| `/ai1:okf-validate-bundle` | Check that an Open Knowledge Format (OKF) bundle is conformant with the v0.2 spec (§11). | Imported from [okf-skills](https://github.com/scaccogatto/okf-skills) (MIT; the skill; its validator rewritten in Node) |
| `/ai1:okf-visualize-bundle` | Render an Open Knowledge Format (OKF) bundle as a single self-contained, interactive HTML graph (viz.html) of its concepts and links. | Imported from [okf-skills](https://github.com/scaccogatto/okf-skills) (MIT; the skill and its viewer page) |
| `/ai1:messages-draft-message` | Draft an email or message to one of the project's contacts (a client, a teammate, a provider) with who they are in the project and the person's own relation and tone with them. | Written in ai1 |

### Think before building

| Skill | What it does | Origin |
|---|---|---|
| `/ai1:ideas-brainstorm-topic` | Brainstorm with the person on a problem, an innovation or a software architecture, grounding ideas on how others did it (web, and scientific papers when the topic needs them), generating from several angles and converging to a few explained options. | Based on [Superpowers](https://github.com/obra/superpowers) (brainstorming: one question at a time, only what changes the decision, goals before options), [BMAD Method](https://github.com/bmad-code-org/BMAD-METHOD) (brainstorming: techniques chosen by kind of problem, diverging apart from converging, ideas logged to resume), [Compound Engineering](https://github.com/EveryInc/compound-engineering-plugin) (ce-ideate: web research before ideas, parallel angles, a reason for every rejected idea), [STORM](https://github.com/stanford-oval/storm) (Co-STORM: bring up retrieved findings the conversation has not covered), [Si et al. 2024](https://arxiv.org/abs/2409.04109) (LLM ideas duplicate and LLM judges are near chance: deduplicate, compare in pairs, the person decides), [Verbalized Sampling](https://arxiv.org/abs/2510.01171) (asking for ideas with their probabilities for more diverse ideas), [AI Scientist](https://github.com/SakanaAI/AI-Scientist) (novelty check of an idea against the literature) |
| `/ai1:sizing-design-before-code` | Design a task with the person and get the design approved before any code. | Based on [gentle-ai](https://github.com/Gentleman-Programming/gentle-ai) (ODD: sizing by risk, the plan starting with the request word for word), [Superpowers](https://github.com/obra/superpowers) (a fresh reviewer with the main model (cheap reviewers missed planted defects), one capped round), [EpicenterHQ adversarial-review](https://github.com/EpicenterHQ/epicenter) (the critic reads the goal and constraints before the proposal, against anchoring), [FPBench](https://arxiv.org/abs/2508.03622) (the request's premises checked on purpose, since models catch a faulty premise mainly when asked to) |
| `/ai1:later-write` | Note down for later large changes and future features that are NOT decided yet, in .ai1/later/ (called by number, "later 0003"). | Written in ai1 |

### Build and verify

| Skill | What it does | Origin |
|---|---|---|
| `/ai1:verify-audit-design` | Have a fresh critic on the strongest model available audit a decision, a code design or an architecture, without a plan, and return evidence-backed objections and a verdict. | Based on [laurigates adversarial-review](https://github.com/laurigates/claude-plugins/blob/main/agent-patterns-plugin/skills/adversarial-review/SKILL.md) (a fresh critic per lens for high-stakes work, findings with evidence and a fixed verdict), [addyosmani doubt-driven-development](https://github.com/addyosmani/agent-skills/blob/main/skills/doubt-driven-development/SKILL.md) (the claim and the author's reasoning withheld from the reviewer, evidence against it kept), [Olaf Zimmermann, ADR review](https://ozimmer.ch/practices/2023/04/05/ADRReview.html) (missing options, honest consequences and the all-praise review as anti-pattern), [Gary Klein, project premortem](https://hbr.org/2007/09/performing-a-project-premortem) (objections asked as why it already failed) |
| `/ai1:verify-debug-systematically` | Find the root cause of a bug, a failing test or unexpected behaviour before changing code, and stop after repeated failed fixes. | Based on [Superpowers](https://github.com/obra/superpowers) (`systematic-debugging`), [Matt Pocock's skills](https://github.com/mattpocock/skills) (`diagnosing-bugs`), [Compound Engineering](https://github.com/EveryInc/compound-engineering-plugin) (`ce-debug`) |
| `/ai1:verify-evaluate-llm-prompts` | Evaluate and improve an LLM step (extraction, classification, judge, verifier) with evidence before blaming the model. | Based on [Hamel Husain and Shreya Shankar](https://hamel.dev/blog/posts/evals-faq/) (error analysis of LLM evals) |
| `/ai1:verify-preflight-audit` | Have a fresh read-only agent audit a costly or irreversible step against reality (live config, spend limits and balances, real data, rollback) before it runs, and return a verdict the person sees before consenting. | Based on [Gary Klein, project premortem](https://hbr.org/2007/09/performing-a-project-premortem) (reviewers reach their own view before seeing the author's), [Google SRE launch checklist and readiness reviews](https://sre.google/sre-book/launch-checklist/) (a short checklist from past failures plus an open question judged on live data) |
| `/ai1:test-plan-scenarios` | Decide what a change needs tested before it ships and test it the way people use it: levels by what the change touches, scenarios by a QA agent that never reads the code, tests on a real replica, and proof that a fix's test catches the bug. | Based on [Playwright test agents](https://playwright.dev/docs/test-agents) (a planner that explores the app and writes the scenarios, apart from the generator that writes the tests), [Testing Trophy](https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications) (most of the confidence from integration tests that use the software as people do), [Software Engineering at Google, ch. 13-14](https://abseil.io/resources/swe-book/html/ch13.html) (test state, not interactions; real implementations over doubles; test size by cost), [Meta ACH](https://arxiv.org/abs/2501.12862) (a test is kept only when it fails on a planted fault), [Testora](https://arxiv.org/abs/2503.18597) (the intent of a change (its request) as the oracle of its tests), [Mathews & Nagappan 2024](https://arxiv.org/abs/2412.14137) (LLM test generators built to pass validate the bugs: tests apart from the code, run on the bug), [Birgitta Böckeler, Thoughtworks](https://martinfowler.com/articles/exploring-gen-ai.html) (review the tests an agent writes as closely as its code) |
| `/ai1:worktrees-plan-recipe` | Complete, refine or revise how this repository makes git worktrees, one per change: the project recipe on top of the basic recipe ai1 works out from the repo. | Written in ai1 |
| `/ai1:danger-write-rule` | Turn a way of doing things that must not happen in this project into a guardrail - a guard rule that asks about or refuses a command or edit breaking it, also checked on commits when it can be - after picking the lowest mechanism that can check it. | Written in ai1 |
| `/ai1:reuse-encapsulate` | Turn work that keeps coming back in this repo into a reusable piece (rule, hook, script, skill, MCP entry) or complete or merge one the project already has, after the person says yes to the one-line proposal. | Based on [Harness²](https://github.com/google-research/harness2) (one rule from its reflector: a failure becomes a rule of the piece only when the sessions show its cause), [Superpowers](https://github.com/obra/superpowers) (`writing-skills`: watch the agent fail without the text first, the form of a rule follows the failure, a description says only when) |

### Interfaces

| Skill | What it does | Origin |
|---|---|---|
| `/ai1:design-gather-brand` | Gather a client's brand (colours, logo, typefaces, images) before designing its UI: from this repo, the person's other projects with that client, the client's website, then the person; record it under `## Brand` of the design-system context so every design uses it. | Written in ai1 |
| `/ai1:design-review-usability` | Check that a UI flow is intuitive for the profile of user who will use it, not only that it works: an agent that knows only the profile and the goal tries the task in the browser, then every step is walked with the cognitive-walkthrough questions; findings by severity, on the storyboard. | Imported from [Impeccable](https://github.com/pbakaus/impeccable) (Apache 2.0; the cognitive load checklist of its critique rubric); based on [UXAgent](https://github.com/neuhai/UXAgent) (an agent playing the user) |
| `/ai1:storyboard-record-flow` | Record the user flow of a visual change as a storyboard (steps and screenshots, before vs after, the files it takes in and gives out) the person reviews without running the app. | Written in ai1 |

### Sessions and other repos

| Skill | What it does | Origin |
|---|---|---|
| `/ai1:session-delegate-change` | Have a change to another repository made by a session started in that repository, with its own rules, and relay its questions to the person. | Written in ai1 |
| `/ai1:session-fork-conversation` | Fork the current conversation into a new one, either a full copy or a clean one with a written handoff, or split it after the fact when a side task grew inside it. | Written in ai1 |
<!-- skills:end -->

You do not edit a skill to adapt it; you add rules to it, for the whole project
(`.ai1/skills/<feature>/customization.md`) or only for you (`~/.config/ai1/...`). The agent offers to
save a rule when you correct how a skill works. [More](docs/reference.md#customize-a-skill).

## Configuration

Everything ai1 writes in a repo lives in `.ai1/`:

```text
.ai1/
├── config.json   features and settings of the repo (committed)
├── okf/          project knowledge, an OKF bundle (committed)
├── later/        changes not decided yet (committed)
├── reuse.json    repeated work you chose not to turn into a tool (committed)
└── work/         plans and progress (ignored by git)
```

`config.json` is small; `/ai1:core-setup-repo` writes it for you:

```json
{
  "$schema": "https://raw.githubusercontent.com/Edvantage26/ai1/main/schema/ai1.schema.json",
  "version": 2,
  "features": { "storyboard": false },
  "trunk": "main",
  "verify": ["npm test"]
}
```

Without it ai1 stays inactive in that repo. Every field: [docs/reference.md](docs/reference.md#generic-frame-project-content-ai1configjson)
and the [schema](schema/ai1.schema.json).

## Principles

- **Mechanisms over prompts.** If a rule matters, a hook enforces it.
- **Friction proportional to risk.** Silence for the trivial, ceremony only where failure is expensive.
- **Evidence before claims.** Work is done when a command shows it, not when the agent says so.
- **No surprises on your machine.** Hooks are plain, readable scripts. No network calls, no
  auto-update, and no permission to commit or push on your behalf.

## FAQ

**Does ai1 commit or push for me?** No. It never grants the agent git permissions; you decide.

**What if a hook gets in my way?** Switch its feature off in `.ai1/config.json` or run
`/ai1:core-setup-repo` again. If ai1 itself fails, it never blocks the agent; the agent offers to
report it with `/ai1:core-report-issue`.

**Does it work with Superpowers or other plugins?** Some plugins do the same job (Superpowers forces
its own planning, worktree and verification skills on every task). The setup lists the ones you have
enabled, says why each overlaps and asks which to disable in that repo only. [Details](docs/reference.md#install-in-detail).

**Is it stable?** Early (see the release badge). The `okf` and `danger` features are verified in real
sessions; the rest is tested and newer. Anything not built yet is marked *planned* in the reference.

**How do I try a change to ai1 itself?**

```bash
npm test                                  # node:test, no dependencies
claude --plugin-dir . -p "..."            # a real session with this checkout, without installing it
claude plugin validate .
```

## Credits

The design draws on [Superpowers](https://github.com/obra/superpowers) (methodology as skills,
verification before completion) and [rsc-harness](https://github.com/ericrisco/rsc-harness)
(memory/hands/trade/reflexes, work lanes, refuting reviewers). The design checks take ideas from
[Impeccable](https://github.com/pbakaus/impeccable) and [Hallmark](https://github.com/Nutlope/hallmark),
written from scratch. The OKF toolkit comes from [okf-skills](https://github.com/scaccogatto/okf-skills)
by Marco Boffo; the OKF specification is (c) Google LLC. What each skill and hook takes from where is
in the [Skills](#skills) and [Hooks](docs/reference.md#hooks) tables; licenses and notices in
[THIRD-PARTY.md](THIRD-PARTY.md).

## License

[MIT](LICENSE)
