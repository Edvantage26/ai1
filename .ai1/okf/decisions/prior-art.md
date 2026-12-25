---
type: Decision
title: Prior art - take ideas, not code
description: What was reviewed before designing ai1, what was taken from each, and what the community says about it.
tags: [decision, prior-art]
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-24T22:15:25Z'
---

First review on 2026-10-30 by reading the repositories.

| Project | What it is | Taken | Left out |
|---|---|---|---|
| [Superpowers](https://github.com/obra/superpowers) v7.0.1 | 14 method skills + one SessionStart hook | Verification before completion, fresh implementer + separate reviewer, "red flags" tables against rationalization, evals of skills | Enforcement is prompt-only; forced brainstorming on every task |
| [rsc-harness](https://github.com/ericrisco/rsc-harness) v3.6.0 (MIT) | Meta-harness: memory/hands/trade/reflexes, lanes Answer / FTD (Fast-Track Development) / ASDD (Agent Spec-Driven Development), hooks, 269 skills | The four pieces, lanes, tools with connection tests, refuting finding-verifier, OKF as memory | Auto-update from npm every session, grants `git commit`/`git push` without asking, ~56k lines of skills |
| [andrej-karpathy-skills](https://github.com/forrestchang/andrej-karpathy-skills) | One CLAUDE.md with four rules against common LLM coding mistakes: think before coding, simplicity first, surgical changes, goal-driven execution | Simplicity first and surgical changes, in the [craft feature](/features/craft.md) | Think before coding and goal-driven execution: already covered by lanes and the verify gate |
| [Impeccable](https://github.com/pbakaus/impeccable) (Apache 2.0, Paul Bakaus; reviewed 2026-11-08) | Design skill for coding agents: one `/impeccable` skill with ~24 commands (critique, audit, polish...), `PRODUCT.md`/`DESIGN.md` context, and a deterministic anti-pattern detector (62 rules, Rust) run as a hook, CLI and browser extension | The detector-as-hook idea and rule ids, re-implemented for source text, and the product/design context (as OKF concepts) in the [design feature](/features/design.md) | The command set and its reference texts: install Impeccable for those; ai1 points to it when present |
| [Hallmark](https://github.com/Nutlope/hallmark) v2.0.0 (MIT, Together AI; ~58k stars; reviewed 2026-11-20 at commit `04977e1`) | Design skill that generates new pages: 50 themes, ~80 tiered gates (Floor / Reflex waivable on the record / Finish), `sloplint` (static + puppeteer render at 8 widths), fresh-context hero and finish reviews, Floor-only PostToolUse hook | Nine static gates rewritten as [design](/features/design.md) rules, a `/hallmark` line in the brief when installed, and the Hallmark-page skip; see [Hallmark review](#hallmark-review-2026-11-20) | Themes, photo library, the stamp, tokens-only and 80-words house rules, the render tier (needs puppeteer + Chrome) |
| [rsc-factory](https://github.com/gregoryjp/rsc-factory) (unofficial) | PRD-to-product engine outside the agent | Risk classifier idea (auto vs human PR) for a future pipeline mode | Whole engine: out of scope |
| [graphify](https://github.com/gmh5225/graphify) (reviewed 2026-11-09 from its docs and third-party reviews, not its code) | `/graphify` skill: tree-sitter code graph + LLM pass over docs/PDFs/images into `graphify-out/` (`graph.json`, `GRAPH_REPORT.md`, `graph.html`), Leiden clusters, EXTRACTED/INFERRED/AMBIGUOUS edges, PreToolUse nudge on Grep/Glob, MCP server, git hooks | Nothing yet; see [graphify review](#graphify-review-2026-11-09) | The LLM semantic pass (the OKF bundle covers it, curated), Python + native deps, git hooks, a committed `graph.json` |
| [gentle-ai](https://github.com/Gentleman-Programming/gentle-ai) (MIT; reviewed 2026-11-09 from its docs and `odd/tasks/`) | Go installer that configures many agents: persistent memory (Engram), ODD (Organic-Driven Development) as its only workflow after retiring SDD/OpenSpec, risk-tiered review (RDD), skills, personas | Sizing by "resumable from the request + `git diff`" and its fuller risk list, the request word for word in the plan, handoffs by reference, in [lanes](/features/sizing.md); see [gentle-ai review](#gentle-ai-review-2026-11-09) | Engram, test-first by default, mandatory delegation, ~400-line work units and chained PRs, RDD consent, ~40 KB of routing prompt |
| [Everything Claude Code (ECC)](https://github.com/affaan-m/ECC) (MIT, Affaan Mustafa, Anthropic x Forum Ventures hackathon winner; reviewed 2026-11-09 from its hooks and `docs/gateguard/`) | Multi-harness kit: ~1,068 skills, ~70 agents, ~27 hook entries (GateGuard fact-forcing gate, config protection, context monitor, strategic compact, Hookify rules, instinct learning), hosted Pro tier | Check config protection (in [test-guard](../guards/test-guard.md)) and the repeated tool call nudge (`tool-loop`, [verify](../features/verify.md)); see [ECC review](#ecc-review-2026-11-09) | Instinct learning (Haiku in the background), LLM summary in `PreCompact`, tmux/dev-server/format hooks, per-language skill and agent volume, multi-harness shims |
| [Cloudflare security-audit-skill](https://github.com/cloudflare/security-audit-skill) (MIT; reviewed 2026-11-09 from its `SKILL.md` and file list) | One domain skill: guidance mode by default, a 6-phase full audit only on explicit request (recon, hunter waves from a coverage ledger, fresh verifiers per candidate, `findings.json`, independent re-verification, report); every finding needs a crossed trust boundary and a concrete result; target code runs only in an OS-enforced sandbox; budget counted in agent calls with critics and verifiers reserved first; two deterministic Node validators (~1,600 lines) check findings and the ledger | The pattern "loading a skill does not authorize the heavy workflow" and deterministic validators over agent output, as ideas | The skill itself: a third-party domain skill, installed per repo or user from its source, not vendored |

No code is copied at this stage; if any is, it keeps its license notice and attribution.

# Superpowers deep review (v7.0.2, 2026-11-08)

Whole repo read, including `RELEASE-NOTES.md` and `docs/superpowers/specs/`. Its value for ai1 is the
measured failures of prompt-only enforcement, each one a gap a hook can close:

- **Compaction drops rules.** Claude Code re-attaches an invoked skill truncated at 20,000 chars; SDD
  lost its 5-round fix cap and ran 18 rounds; one session made 269 dispatches for ~22 tasks. Their fix:
  an on-disk ledger plus a test failing any `SKILL.md` ≥ 20 KB.
- **Wording.** Token tripwires and recognition tables work; prohibitions on what to write do worse than
  no guidance; a positive recipe works best; shortest phrasing wins. Applies to ai1's block reasons.
- **Cheapen mechanics, never judgment.** Haiku reviewers caught 0/10 planted defects.
- **Review loops churn** unless the re-review is scoped to the findings and capped.
- **Prompt cache.** Changing injected text between prompts rewrote the cache in 83% of sessions.
- Full-suite rule: in 11/12 probe runs the agent ran only the named test file.
- `executing-plans/scripts/task-done` records "task complete" only on exit 0: evidence the agent cannot write.

Candidate ideas, mapped to the [roadmap](../roadmap.md): `verify` Stop gate on "edit after the last
verify run" (scan as in `okf-upkeep`), test-weakening detector, fix-loop counters in a hook, ledger
re-injection on `compact`, reviewer contract (merge-base range, read-only, "declined to judge" list),
`review-package`/`task-brief` scripts, `ai1 doctor --session` (deterministic transcript diagnosis),
opt-in `claude -p --output-format stream-json` evals. Small gaps found in ai1: `danger` misses
`git worktree remove --force` (closed 2026-11-08 with the [worktrees feature](../features/worktrees.md)); `okf-index` re-injects on `resume`; the `/ai1:core-setup-repo` description
describes the workflow instead of only triggers.

Left out: the "1% chance" bootstrap prose, forced brainstorming and its network server, the full SDD
choreography, agent-run merge/push, multi-harness shims, jq/yq scripts. Superpowers has no CI.

# Naming: SDD is ambiguous

In Superpowers, SDD = **Subagent**-Driven Development (one fresh subagent per plan task + review). In the
industry (GitHub Spec Kit, Kiro, Tessl) SDD = **Spec**-Driven Development; rsc-harness calls its lane ASDD.

# Community view (2026-11-08)

- Spec-driven: oversized for small changes (Kiro turned a bug into 16 acceptance criteria), heavy
  repetitive markdown to review, agents still ignore the spec, "waterfall strikes back"
  ([Böckeler](https://www.martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html),
  [marmelab](https://marmelab.com/blog/2025/11/12/spec-driven-development-waterfall-strikes-back.html)).
- Superpowers SDD: very token-hungry and slow; some report it worse than plain Claude/Codex
  ([HN](https://news.ycombinator.com/item?id=48739459)); praised for long, well-scoped tasks and TDD.

Conclusion: it backs [principles](principles.md) (mechanisms over prompts, friction proportional to
risk). Take the cheap mechanisms; keep any heavy spec/subagent lane opt-in, with FTD as default.

# Alternatives to SDD (2026-11-08)

- **Explore → Plan → Code → Commit** (Claude Code best practice): read and plan in plan mode, then code and verify.
- **Research → Plan → Implement** (HumanLayer, Dex Horthy): each phase in a fresh context; progress
  compacted on purpose into a file ("frequent intentional compaction").
- **Ralph loop** (Geoffrey Huntley): `while true` piping one prompt into the agent; state in files + git;
  exit only on external backpressure (tests, types, linters, coverage). Fails on irreversible side effects.
- **Augmented coding** (Kent Beck): strict TDD + Tidy First, fast tests always running, reject disabled
  tests and unasked-for features.
- Heavier role-based kits (BMAD, GSD) sit closer to SDD.

Common thread: small increments, state on disk, and an exit gate the agent cannot declare by itself.
That is ai1's `verify` gate plus test-weakening detection, independent of the chosen workflow.

# Comparisons of methodologies (2026-11-08)

All small samples; read as signals, not proof.

- **Head-to-head, 2026-10-13** ([Fontoura](https://felipefontoura.com/articles/spec-driven-development-tools-compared/)):
  same 24-line repo, same model, n=1. Quality within one checklist item for all four; cost 8x apart:
  Superpowers 7.0.0 40 s / $0.33 / 0 spec lines; BMAD 217 s / $1.89; OpenSpec 277 s / $2.16;
  Spec Kit 473 s / $2.84 / 690 spec lines for a 9-line change. A reproducible 3-run version with a
  scripted 13-item checklist is proposed in petruseugene/full-development-cycle#12 (open).
- **TDD in the agent loop** ([Böckeler](https://martinfowler.com/articles/exploring-gen-ai/tdd-in-the-agent-loop.html)):
  3 greenfield tasks, blind Opus judge. Non-TDD ranked better; TDD cost 3-8.5x tokens; no mutation-score
  difference. Author stopped asking agents for test-first.
- **Spec tools on a real feature** ([Eretz Kdosha](https://ranthebuilder.cloud/blog/i-tested-three-spec-driven-ai-tools-here-s-my-honest-take/)):
  OpenSpec 4.0/5, BMAD Quick 3.74, BMAD Full 3.65, Spec Kit 2.77; none ready for enterprise unmodified.
- **Survey** ([Sakasegawa](https://nyosegawa.com/en/posts/coding-agent-workflow-2026/)): what matters is
  closing the feedback loop deterministically, humans at structured points, short sessions.

Takeaway for ai1: process weight buys little measured quality and costs a lot; cheap deterministic
checks are the part every workflow benefits from. ai1's own evals should measure cost and turns as well
as pass/fail, against a plain-Claude control, as these benchmarks do.

# Worktrees (2026-11-08)

Reviewed before the [worktrees feature](../features/worktrees.md):

- **Claude Code native** (`claude -w`, `EnterWorktree`, subagent `isolation: worktree`): worktrees in
  `.claude/worktrees/`, `.worktreeinclude` copies gitignored files, isolation checks block edits and
  git aimed at the main checkout, exit asks before deleting work. A `WorktreeCreate` hook replaces
  creation entirely (losing the sweep marker, PR refs and `.worktreeinclude`). Hooks get the worktree
  in `cwd` while `CLAUDE_PROJECT_DIR` stays at the launch checkout. No modes, ports or recipe.
- **Superpowers** `using-git-worktrees` / `finishing-a-development-branch`: detect state with
  `git-dir` vs `git-common-dir` (plus a submodule guard), consent first, native tool before
  `git worktree add` (naming the tools took compliance from 2/6 to 50/50), provenance-based cleanup,
  never `--force`. Per-worktree env, ports and path hooks explicitly deferred.
- **Worktrunk** (`.config/wt.toml`): hooks per event, `hash_port` (stable port per branch),
  `copy-ignored`, copy-on-write build caches, one-command merge.
- **git-worktree-runner** (`.gtrconfig`): copy include/exclude of files and folders, `postCreate`,
  `trust` before running repo-defined commands.
- **A private per-project skill** (~1,500 lines + tests): light/full/source-only via sparse-checkout,
  read-only dependency cache per version linked into each worktree, `writable` escape hatch, isolated
  build outputs, build slots and locks, finish with knowledge checks, drop with a bundle, reminder hook.

Taken: state detection from git metadata, consent and one-line proposal, native `EnterWorktree` to
enter, `.worktreeinclude` support, a stable port per name, copy-on-write when available, checks
before integrating, bundle on drop, never force. ai1's own: a recipe planned with the person and saved
as a project skill, mode chosen by free disk on each machine, a tree root and a shared root in hooks.
Measured on the way: `git worktree remove` without `--force` deletes ignored files silently; a
symlink over a tracked path shows it as deleted and `commit -a` removes it.

# graphify review (2026-11-09)

Popular on GitHub, little independent evaluation (HN submission: 3 points, no comments). Findings:

- **Solid part:** the deterministic tree-sitter extraction (~23 languages, no LLM).
- **Weak parts:** the LLM pass is not reproducible and overwrites AST nodes on id collision; inferred
  edges let an agent describe code paths that do not exist; the graph goes stale between rebuilds; the
  native tree-sitter binding broke the whole tool on Apple Silicon; Leiden needs Python < 3.13 and falls
  back to Louvain silently; no reproducible test suite, untagged fast-moving releases.
- **Token claims are the vendor's:** 71.5x comes from one curated 52-file corpus against "read every
  file" and excludes build cost; third-party estimates: little gain under ~100 files, 6-15x at 100-500,
  30x+ above 500.
- **Overlap with ai1:** `graph.html` ≈ [/ai1:okf-visualize-bundle](../features/okf.md), the nudge ≈
  `okf-recall`/`okf-file-context`, file → node ≈ `okf-file-map`, confidence tags ≈ OKF v0.2 trust and
  provenance.
- **Ruled out for ai1:** embedding graphify or its LLM pass; a function-level call graph built in
  ai1 (an LSP resolves it exactly); git hooks to rebuild.
- **Still open:** a zero-dependency module (import) graph in Node, as a cache like `okf-file-map`, not
  as bundle concepts. Not decided.

- **Update (2026-11-16, README of the current release):** code is now parsed only with tree-sitter
  (~40 languages, `EXTRACTED`/`INFERRED` confidence per edge, no LLM, offline: `graphify extract
  --code-only`); the LLM pass runs only over docs, PDFs and media, with the assistant's model or the
  first API key found in the environment (`GRAPHIFY_BACKEND=none` disables it). `# NOTE:`/`# WHY:`
  comments and ADR citations become nodes linked to the code. `graphify install` registers a skill and
  Read/Grep hooks for the assistant (`--strict` denies reads until the graph is queried): for a trial,
  use the CLI only. Its benchmarks are its own harness (ERPNext key facts 82% vs 70.8% grep/read, n=6).

Sources: [Pantheon analysis](https://pantheon-org.github.io/agentic-context/analysis/graphify/),
[explainx.ai](https://explainx.ai/blog/graphify-codebase-knowledge-graph-skill-claude-code-cursor-codex-trending-2026),
[RoboRhythms](https://www.roborhythms.com/graphify-review/).

# Skills and hook packs survey (2026-11-09)

Web survey of popular skills and plugins, read from READMEs, not code. Most skills are domain skills
(documents, frameworks, marketing), out of ai1's scope; the useful part is hook packs.

- **[karanb192/claude-code-hooks](https://github.com/karanb192/claude-code-hooks)** (MIT, JS, ~580 stars):
  `protect-tests` (block deleting, renaming or disabling tests), `config-guard` (block edits to guardrail
  config and hooks), `protect-secrets` (no reads of `.env`, SSH keys, credentials), `subagent-spawn-cap`
  (warn at 20, deny at 60 per session), `dead-end-registry` (warn before retrying a reverted approach),
  `instructions-audit` (hidden directives in CLAUDE.md), `dead-rules-audit` (CLAUDE.md rule compliance).
- **[agent-guard](https://github.com/hahahahahahahahah6/agent-guard)** (MIT, Python stdlib, 0 stars,
  178 tests): test-tampering at Stop (hash snapshot at SessionStart; tests changed with no source
  changed), regex "tamper shapes" on added test text (weakened asserts, skip/only, mocking the subject,
  RNG or time patching, snapshot updates), and a **cross-tool write guard**: Bash writes (`sed -i`,
  `tee`, heredocs, `cp`/`mv`) bypass any Edit/Write hook.
- **Anthropic `security-guidance`** (official, 2026-05-27): deterministic scan of ~25 insecure code
  patterns on Edit/Write, extensible with `.claude/security-patterns.yaml`. Insecure code, not secret
  files: no overlap with a `secrets` guard. Point to it when present, as with Impeccable.
- Covered already, left out: planning-with-files and handoff skills (sizing `plan.md`, compaction
  restore, brief fork); `code-review` and `skill-creator` (official, point to them);
  [trailofbits/skills](https://github.com/trailofbits/skills) (security research domain).

Gaps found in ai1 (checked in `src/`): nothing guards `.ai1/config.json`, `.claude/settings.json` or
the hooks against the agent switching its own rules off; no test-weakening detector yet. Bash writes
are already handled: the Stop checks (`okf-upkeep`, `verify-gate`) judge by git and mtimes, and
`src/core/shell-writes.mjs` feeds `session-writes`, `sizing-gate` and the bundle-edit count; only the
PostToolUse checks matched on Read/Edit/Write (`okf-file-context`) miss a file written by Bash.
`dead-end-registry` (keyword recall of reverted approaches from a JSONL outside the repo) is covered by
OKF: Decision concepts and per-concept "ruled out" notes, the upkeep reminder's "what was ruled out",
recall by message and by file; the only miss is a short try-and-revert that leaves no diff and fewer
than 10 investigation steps. Built on 2026-11-09 (v0.21.0): config guard, test-weakening guard, repo
rules, credential deny rules and a decision log, see [harness guards](harness-guards.md). Still
candidates, not decided: a subagent cap and a systematic-debugging method skill. The short
try-and-revert gap was closed the same day by okf-upkeep's reminder for attempts undone in the session.

Checked against the code (2026-11-09; hooks.json has no PreToolUse matcher for Read, Grep, Glob, Agent or Task):

| Idea | In ai1 | Gap |
|---|---|---|
| config-guard | no (built 2026-11-09) | `danger` reads `ignore_rules` from `.ai1/config.json`, which the agent can edit; nothing guards it, `.claude/settings*.json` or `hooks/`; `verify-gate` ignores `.claude/**` and `.ai1/**`. `listShellWriteTargets` can be reused |
| protect-tests | partial (test-guard built 2026-11-09) | `verify-gate` needs a passing run, but nothing reads test content: a weakened suite passes |
| protect-secrets | no (deny rules in `ai1 init`, 2026-11-09) | needs a Read/Grep matcher and a parser of shell read targets |
| subagent cap | no | Agent/Task only mark "may write" in `session-writes` |
| instructions-audit | partial | `okf-claude-md-check` is the scanner to extend; no invisible-Unicode or `curl\|sh` checks |
| dead-rules-audit | no | `transcript-scan` could feed it, in `ai1 doctor --session` |

# Method skills survey (2026-11-09)

Read from READMEs. [Compound Engineering](https://github.com/EveryInc/compound-engineering-plugin) (Every,
MIT): plan -> work -> review -> **compound**, learnings in `docs/solutions/` found by later plans - the same
loop as the OKF bundle with upkeep and recall. [Matt Pocock's skills](https://github.com/mattpocock/skills)
(MIT): `diagnosing-bugs`, `grill-with-docs` (glossary + ADRs), `handoff`, `tdd`, two-axis `code-review`,
and `retro` (environment fixes after sessions) - taken as the [retro](../features/retro.md) of the ai1 repo.
HumanLayer RPI: `research_codebase` -> `create_plan` -> `implement_plan` -> `validate_plan` (check the
implementation against the plan's criteria). Trail of Bits `differential-review` and `fp-check` (security
domain; `fp-check` is the "finding verifier" idea). Built the same day: the debugging method skill with
a fix-attempt counter hook (three sources converge on the same loop; [verify feature](../features/verify.md)).
Still a candidate, not decided: checking a deep plan against `progress.md` and the diff before `status: done`. Left out: strict TDD (3-8.5x tokens, no measured gain),
autonomous commit/push pipelines (`lfg`).

# Harness and memory projects (2026-11-09)

Read from source or READMEs by subagents; popularity from the GitHub API.

- **hookify** (official, Apache-2.0): regex rules as `.claude/hookify.<name>.local.md` (event, pattern
  or conditions, `warn|block`, body = message), re-read on each call; `/hookify` with no argument mines
  recent corrections. Idea: repo-declared block/warn rules through the `danger` engine, a skill drafting
  one from a correction after a yes.
- **ralph-loop** (official, Apache-2.0): Stop hook re-feeding the prompt until a self-declared
  `<promise>` or an iteration cap; state file keyed by session. `verify` is the deterministic version
  and already gives up after 2 blocks per situation. Nothing to take then; on 2026-12-05 its Stop-hook
  continuation became `plan-runner`, with the plan's checklist instead of the promise (below).
- **security-guidance** v2.0.18 adds an LLM diff review at Stop and an async reviewer on `git commit`,
  with environment kill switches per layer. Other official plugins overlap: `feature-dev` (deep sizing),
  `claude-md-management` (`okf-tidy-claude-md`), `explanatory-output-style` (brief injection).
- **trailofbits/claude-code-config** (~2.1k stars, no license: ideas only): permission deny rules for
  credential paths and destructive commands, which bind Bash only under `/sandbox`; "hooks are
  guardrails, not walls". Idea: `/ai1:core-setup-repo` offers credential `Read`/`Edit` deny rules in
  `.claude/settings.json`, zero runtime cost.
- **Continuous-Claude v3** (MIT, ~3.9k stars, stale since 2026-01): ledgers, YAML handoffs written on
  PreCompact, Postgres + pgvector, embeddings, daemons, a headless Claude extracting learnings. Opposite
  of [principles](principles.md); sizing already restores plan progress after compaction.
- **claude-mem** (Apache-2.0, ~115k stars): every hook posts to a Bun worker whose observer LLM
  compresses activity into SQLite + Chroma, per machine; telemetry on by default; code readings report
  unbatched calls, no timeouts, shell injection. Its three-step progressive disclosure is what
  `okf-recall` already does (pointers only). Critique to answer with data: memory add-ons cost context.
- **Engram** (MIT, ~7.9k stars, reviewed 2026-11-09 from its docs; the memory layer of gentle-ai): Go
  binary, per-machine SQLite + FTS5 behind a 27-tool MCP; the agent saves small observations
  (`mem_save`, `topic_key` upserts) and a summary per session, then retrieves them on demand
  (`mem_search` → detail); Claude hooks inject context at start and after compaction and capture
  prompts; git-chunk or cloud sync. Episodic, opaque and recall left to the agent, where OKF is
  curated, in the repo, reviewed in PRs and recalled by hooks; not integrated. Idea worth keeping: a
  review interval by knowledge type (config 3 months, decision 6, architecture 12) that flags stale
  entries as `needs_review` without hiding them - OKF drift today only fires when cited code changes.
  Left out: a per-session summary (tokens at every close; `git log` and plan progress cover most).
- **claude-code-hooks-mastery** (~4k stars, no license): demo of all 13 hook events in `uv` Python.
  Ideas: an opt-in local JSONL log of hook decisions (module, decision, ms) for misfires and
  `/ai1:core-report-issue`; a PermissionRequest handler allowing commands already classified safe.

# Visual walkthroughs of UI changes (2026-11-09)

Reviewed from docs and posts (not code) for the planned walkthrough feature (`.ai1/work/walkthrough/plan.md`):
- **[ProofShot](https://github.com/belinwu/proofshot)**: CLI that records an agent's browser session and
  bundles screenshots, errors and video into `SUMMARY.md` + an HTML viewer for a human. Closest idea;
  aimed at proof of work, not at the user's view of a flow, and has no before/after.
- **Playwright HTML report / trace viewer**: static and shareable, but a debugging tool (actions, DOM,
  network), not a storyboard. Playwright's screencast is pitched as "agentic video receipts".
- **[Argos](https://argos-ci.com/blog/playwright-mcp-visual-testing)**: pixel diffs against baselines in
  CI; Playwright MCP itself has no baselines or diffing.
- Caveat (VISTA paper, cited by Argos): visual fidelity and functional correctness diverge, so a
  storyboard validates the flow as seen, not that it works.
- **Google Drive does not render HTML** (it downloads it or shows the source); it previews PDF and
  images, also on mobile. Anything for a file-sync destination should be a PDF.

# gentle-ai review (2026-11-09)

ODD (`docs/usage.md`): authorize → explore → resolve uncertainty → classify by size → for large work
one feature document `odd/tasks/<x>.md` (`## Specs` with `S#` quoting the user verbatim, `## Tasks`
with the commit of each, `## Log` whose `L1` is the request verbatim), mirrored to Engram → task by
task with test-first and ~400-line work-unit commits → RDD review gated by assessed risk.

- Signal: they retired SDD/OpenSpec for ODD (issue #4959), and softened mandatory delegation for cost
  (`odd-spend-proportionality`), in line with [Comparisons of methodologies](#comparisons-of-methodologies-2026-11-08).
- Taken, as text only: a task is small when it could be resumed from the request and `git diff`
  alone, never by file count; high risk also covers concurrency, deploy/environment and code no
  test would catch; the deep plan starts with the request word for word; subagents get the plan path
  and `S<n>`, not a paraphrase.
- Maybe later: comparing the output (stdout, stderr, exit code) of existing commands before and after
  a change, to pin unasked-for differences as regressions.
- Left out: everything is prompt (one ~40 KB routing file rendered for 12 agents), so it shares the
  compaction weakness ai1 closes with hooks; its task logs are long and token-heavy.

# ECC review (2026-11-09)

Everything Claude Code, read at commit of 2026-11-06. Most of it is content volume; the mechanisms are
in `scripts/hooks/` and the evaluation in `docs/gateguard/`.

- **Measured: a fact-forcing gate changed no outcome.** GateGuard denies the first edit of a file until
  the agent answers questions (importers, callers, data schema). Their pilot (72 sessions, Sonnet,
  4 arms: off, gate, gate minus the target question, placebo) passed 18/18 in every arm; the gate cost
  ~45% more turns and ~28% more tokens. They call it no measurement (traps too easy), not a refutation.
  Backs [principles](principles.md): no such gate in ai1.
- **Evaluation method worth copying for ai1 guards:** a scenario corpus (20 scenarios, 184 hook calls)
  where each step is labelled `expect` allow/deny, `mustDeny` (any allow is a bypass) and `redundant`
  (a deny repeats work already done); replayed against the working tree and against a git ref, with
  bypasses, redundant denials, denial tokens and fresh-process latency as metrics. Plus the A/B pilot
  with a placebo arm and a pre-registered threshold before paying for a full run.
- **Taken (2026-11-09):** asking before edits to lint/format/type-check config, in
  [test-guard](../guards/test-guard.md); a nudge when the last 5 tool calls are identical (3 gave false
  positives on retries and polling), `tool-loop` in [verify](../features/verify.md).
- **Left as candidates, not decided:** a compaction hint from the real context size (last `usage` in
  the transcript, not a tool-call count); treating
  [repo rules](../guards/repo-rules.md) reason text as untrusted data, since ECC disables git-tracked
  rules by default ("opening a repo must not activate repo-authored instructions").

# Usability review skills (2026-11-14)

Asked by the person: a skill that checks a UI is intuitive for its user profile, not only that it works.

| Project | What it is | Taken | Left out |
|---|---|---|---|
| [Impeccable `critique`](https://impeccable.style/docs/critique) (Apache 2.0, ~110k stars) | Page critique by two isolated subagents (design review + detector/browser): Nielsen 0-4, cognitive load checklist, emotional journey, generic and `PRODUCT.md ## Users` personas on the primary action, P0-P3 | Cognitive load checklist and working memory rule, copied with attribution; the `## Users` heading and the P0-P3 scale | The command itself: point to it for page critique |
| [UXAgent](https://github.com/neuhai/UXAgent) (CHI'25; README says MIT, no LICENSE file; 121 stars, last push 2025-11) | Python framework: generated personas as LLM agents doing a task in Playwright, traces, post-run questionnaire; a fork runs on `claude -p` | The idea: an agent that knows only the persona and the goal tries the task | The code (license unclear, heavy, minutes per persona) |
| sweetclaude `design-ux-review` (AGPL-3.0) | Project personas as independent subagents over flows, consensus vs divergence, findings labelled synthetic | The idea of labelling findings synthetic | Any text (AGPL in an MIT repo) |
| [awesome-ux-skills](https://github.com/tommyjepsen/awesome-ux-skills) (316 stars, no license) | Loose UX skills: Nielsen review, cognitive load, WCAG, persona building | Nothing new | No cognitive walkthrough, no persona testing |

Gap found: none tests a multi-step flow by task completion with an agent built from the project's own
profile. Built as [/ai1:design-review-usability](/features/design.md#usability-review-ai1design-review-usability-since-v0370).
Directory listings (mcpmarket, skillsdirectory...) were all "Nielsen + severity" variants.

# Detecting repeated work to encapsulate it (2026-11-13)

Reviewed for an undecided idea: count what sessions repeat and propose turning it into a skill, MCP,
hook or rule, or completing or merging what already exists. Nothing built or decided.

- **ECC continuous-learning v2.1** (read from its `SKILL.md`): an `observe.sh` hook on every
  Pre/PostToolUse writes `observations.jsonl` per project; a background Haiku observer (disabled by
  default, 5 min interval) turns it into atomic "instincts" (trigger, action, confidence 0.3-0.9,
  evidence, scope); `/evolve` clusters them into skills/commands/agents; project → global when seen in
  2+ projects. Ideas worth taking: project scope, promotion across repos, evidence. Against
  [principles](principles.md): an LLM watching every call.
- **Claude Code `/insights`** (community write-ups, no official doc found): on demand, ~30 days of
  local sessions, one Opus-written HTML report in `~/.claude/usage-data/` suggesting skills and hooks.
  It does not read the installed config, so it cannot suggest completing an existing skill.
- **anthropics/claude-code#17161** (prompt-pattern detection with skill suggestions, threshold,
  "don't suggest this"): closed *not planned* on 2026-02-23. Nothing native is coming.
- **Agent Workflow Memory** (ICML 2025): workflows induced from *successful* trajectories only, as
  parameterized, nestable step skeletons (+24.6% Mind2Web, +51.1% WebArena relative). A critique
  attributes the gain mostly to the reusable skeletons.
- **Voyager** / Anthropic **skill-creator**: skills as verified executable code; every new skill with
  evals. A fixed sequence is cheaper as a script than as a skill.
- Transcripts Claude Code already keeps locally are enough to mine offline, without a new per-call hook.

# Knowledge bundles and their evidence (2026-11-16)

Reviewed after the OKF skill doubled in size (160 to 296 lines) in one day from one bundle (a large
live system), to check whether that growth is supported.

- **Karpathy's LLM Wiki** (gist, 2026-04): immutable raw sources, a wiki the LLM writes and keeps,
  a schema file (CLAUDE.md); operations ingest, query and **lint** (contradictions, orphans, gaps);
  `index.md` as map, `log.md` as history. OKF is the same idea, standardized.
- **Cline Memory Bank** (five fixed files); Kilo retired its memory bank for AGENTS.md.
- **DeepWiki / C0**: generated wikis, refreshed or flagged "possibly stale" when the indexed code
  changes a lot; generated from an old branch they describe code no longer in production.
- **Swimm**: docs coupled to code; on each commit it checks the referenced code and labels a doc up
  to date / out of sync (fixed automatically) / outdated (human review). Staleness is the weak point
  of every system; the common fix is "the cited code changed since the concept was written".
- **Mem0, Zep, Letta**: memory of users and conversations, not of a project.

Evidence:
- Gloaguen et al., ETH, [arXiv 2602.11988](https://arxiv.org/abs/2602.11988): context files did not
  raise task success and cost over 20% more; repository overviews did not help; LLM-generated files
  slightly hurt, human-written ones slightly helped; useful content is what the agent cannot infer
  (non-standard practices).
- McMillan, [arXiv 2605.10039](https://arxiv.org/pdf/2605.10039) (1,650 Claude Code sessions): file
  size 25-500 lines, instruction position and splitting into files had no detectable effect on
  adherence; adherence falls as the session goes on.
- [arXiv 2607.27250](https://arxiv.org/html/2607.27250v1): context strategy did not measurably move
  correctness (Claude Code and Codex, 288 runs).
- Anthropic skill guidance: SKILL.md under 500 lines, detail in reference files loaded when needed.

Taken: a bundle earns its cost with what the code does not say (decisions and whys, conventions,
live-system facts, incidents), not with descriptions of code; per-file delivery of concepts
(okf-file-context) matches load-on-demand; skill length under 500 lines is not a measured risk.
Open: a stale-concept warning (cited code changed a lot since `generated.at`), and a small evaluation
(same real tasks with and without the bundle) before adding more produce rules.

Popularity snapshot (GitHub stars via the API, 2026-11-16): automatic capture and generated graphs
lead - graphify ~149k, claude-mem ~117k, Understand-Anything ~93k, supermemory ~32k; curated markdown
wikis are smaller - claude-obsidian ~16.5k, Ar9av/obsidian-wiki ~3.7k, the `llm-wiki` skill inside
alirezarezvani/claude-skills (~30k for 410 skills); OKF is niche - the spec repo ~1.5k, the original
scaccogatto/okf-skills ~450. Stars measure attention, not evidence that the agent works better.

Code-only tools (2026-11-16), stars from the GitHub API:
- **Decisions and whys:** `documentation-and-adrs` in addyosmani/agent-skills (~118k for the pack): ADRs
  in the repo, match the existing ADR convention, detect docs drifted from code - closest in spirit to
  OKF `decisions/`. ADR skills in wshobson/agents (~43k pack) and orchestkit (`decision-history`).
  **selvedge** (~26, MIT): decisions in SQLite under `.selvedge/` keyed by a function, column, route or
  dependency, with rejected options and "what would change my mind", served by MCP/CLI, no LLM calls -
  the lookup by code entity is the idea worth noting. Classic CLIs: adr-tools (~5.8k), log4brains
  (~1.6k), both inactive since 2024.
- **Finding things in code** (structure, not whys): codegraph (~78k, graph synced on code changes),
  codebase-memory-mcp (~49k, tree-sitter + SQLite, 66 languages, arXiv 2603.27277), serena (~31k,
  LSP-based semantic search and edit), code-graph-rag (~5k), graphify and Understand-Anything (see
  above), deepwiki-open (~18k, generated wiki). They answer what calls what, not why.
- **Session memory with a decision type:** claude-mem, engram (see Harness and memory projects):
  per-machine, not in the repo.
- Gap none of them fill: whys from git history and the person, tied to the code files and delivered
  when the file is touched; OKF + okf-file-context is the only one combining both.

Measured (2026-11-16, a private experiment on a large real repo, ~2,700 files): 12 questions (9 why,
3 structure) with verified key facts, 4 variants x 2 runs, `claude -p` read-only, blind LLM judge.
Accuracy: code only 0.83, code + graphify graph 0.83, code + OKF bundle 0.99, both 0.99; no invented
answers. The gap is in whys absent from the code (told by the person, or in commits and deploy config):
0.25-0.42 without the bundle, ~1.0 with it; whys written in docstrings were found from the code anyway
(0.92 vs 0.98). graphify (code-only graph) did not help on whys nor on grep-easy structure questions and
made runs slower; the bundle cut tokens by ~26%. Limits: questions taken from the bundle, no git history
in any variant, 2 runs. Method to reuse for ai1 changes: same questions, variants, blind judge, a table
per question; check the reference answers too (one was wrong and the agents caught it).

Understand-Anything and codegraph (READMEs, 2026-11-16):
- **Understand-Anything** (~93k, MIT, Claude Code plugin): a 5-7 agent pipeline builds
  `.ua/knowledge-graph.json` - tree-sitter for structure, an LLM for summaries, layers, business domains,
  guided tours; dashboard, `/understand-chat`, diff impact, onboarding guide; incremental, post-commit
  hook, the graph can be committed. Generated descriptions of the code (the kind the AGENTS.md studies
  found no gain from), its own README warns of heavy token use on large repos; no whys or decisions.
  Ideas: diff impact before a commit; an onboarding tour as a reading order over the bundle.
- **codegraph** (~78k, MIT): Rust tree-sitter kernel, SQLite in `.codegraph/`, MCP tool
  (`codegraph_explore`) returning the relevant source in one call, auto-sync on every file save,
  anonymous telemetry asked at install. Its own benchmark (7 repos, `claude -p`, 4 runs, the CLI blocked
  in both arms): 88% fewer tool calls, 62% fewer tokens on architecture questions; it also reports ~80%
  more retrieval context left in the window. Structure only, no whys. The serious one of the graphs: a
  candidate companion for structure-heavy questions, not a replacement for the bundle.

Measured codegraph (2026-11-16, same setup plus 6 harder flow questions, 144 runs): whys - bundle 0.98,
code only 0.78, codegraph 0.71; flow questions - every variant 0.76-0.81, codegraph helped only where the
code lives far from where one searches; codegraph alone used more tokens than code only (288k vs 254k),
bundle + codegraph the fewest (189k, 4.4 turns). Finding for consume mode: with a bundle the agent may
stop at the concept's level and miss exact functions (two flow questions fell from 0.83-1.00 to
0.42-0.75); a rule "confirm specifics in the code" is a candidate, to be tested with the same setup
first. Not adopted: codegraph as a recommended companion (no accuracy gain).

# Decision records for agents (2026-11-16)

- **Content (MADR 3/4):** context, considered options, chosen option with its why, consequences; optional
  "Confirmation" (how compliance is checked) and when to revisit. A practitioner with 141 ADRs as Claude
  Code memory (andrewconnell.com, 2026-10): the rejected-alternatives row "stops an agent from suggesting
  the thing I already turned down"; an index by area with keywords; the agent stops and says so when a
  task conflicts with an ADR. Anecdotal, no controlled study found.
- **Capture:** design-rationale research (architectural knowledge vaporization, Tofan et al.; Tang et al.)
  - recording while designing is cheaper than reconstructing later; the main objection is effort. Practice:
  at the end of a plan the agent lists candidate decisions against written criteria and the person
  confirms which deserve a record (an unanswered proposal stays open, else the agent drops it); a
  PostToolUse hook on ExitPlanMode reminding to write the decision log; regex extraction of decisions
  from the transcript exists but is crude.
- **Enforcement:** documentation alone does not stop drift, running checks do (fitness functions,
  ArchUnit, dependency-cruiser); write the check from the decision, not from current code. Code-like,
  checkable specs help weaker models most ("Architecture as Capability Equalizer", arXiv 2608.21747).
- **Upkeep:** superseded records pile up; one practitioner would rewrite a record to the current decision
  with a footnote to the replaced version's commit instead of keeping both.

# Periodic maintenance and per-person role (2026-11-17)

Reviewed from docs and secondary sources while weighing a per-person "architect / developer" role
that gets periodic maintenance tasks (not decided; nothing built).

- **Claude Code `userConfig`** ([manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference.md)):
  a plugin option with `options` is prompted on enable, shown as a picker in `/config`, saved in the
  user's `settings.json` under `pluginConfigs` and exported to hooks as `CLAUDE_PLUGIN_OPTION_<KEY>`.
  Global per person, not per repo. ai1 already uses it for `fork_opener`.
- **Claude Code Auto Dream** (community sources, no official page): background memory consolidation
  gated on both time and activity (24 h and more than 5 sessions since the last one) plus a lock so
  two instances of one project do not run it at once.
- **oh-my-zsh updater**: per-feature mode `disabled | reminder | prompt | auto` plus a frequency in days,
  instead of a yes/no.
- **update-notifier (npm)**: state in `~/.config/configstore/` (`optOut`, `lastUpdateCheck`), opt-out by
  env var or flag, silent in CI and tests.
- **OpenAI "harness engineering"** (secondary summaries; the original returned 403): a recurring
  doc-gardening agent opens fix-up PRs for stale docs; golden principles enforced by recurring
  lint/refactor agents. The output is a change to review, not a chat interruption.
- **Rules-file rot** ([Unblocked](https://getunblocked.com/blog/rules-file-rot)): agent instruction files
  drift because nothing fails when a rule goes stale; one 2026 study reports agents following a stale
  AGENTS.md in 90% of choices.

Ideas worth keeping: offer maintenance only when a cheap deterministic check found something (not
because time passed), gate on time and sessions with a lock, a mode per task, "not now" as snooze with
backoff vs "never" as off, silence in non-interactive sessions, and read the last run from evidence in
the repo when there is some.

# Hallmark review (2026-11-20)

[Hallmark](https://github.com/Nutlope/hallmark) cites Impeccable as inspiration; about 10 of its static
gates already exist in [design](/features/design.md) (overused font, kicker/eyebrow, purple gradient,
glow, cream look, icon tiles, buzzwords...). It generates new landings; ai1 watches any frontend, so
its house rules (stamp in CSS line 1, every colour through a token, ~80 words per screen) would be
noise in existing projects.

- **Its hook** (`scripts/lint-hook.mjs`) runs `sloplint --tier floor` only on files carrying the
  `/* Hallmark` stamp or under a `.hallmark/` folder; outside those it is silent.
- **Its context**: pre-flight reads `design.md`/`DESIGN.md` at the root and `.hallmark/brand-spec.md`,
  not the OKF `DesignSystem` concept.
- **Built on 2026-11-20** (A, B, C below, the person's yes); D stays a candidate, not decided: (A) point to `/hallmark` in `design-brief` when installed, for new
  pages only (its own rule: redesign/audit only when named), within the session-start budget;
  (B) rewrite its static gates missing here: 10a `transition: all` / layout animation, 26a/15 removed
  or fading focus ring, 27 no reduced-motion fallback, 62 content hidden until JS, 28a autoplay without
  `muted` / lazy LCP, 6a/34 `100vh` hero and `100vw`, 30a emoji as icon, 63 middle-dot meta and glued
  arrows, 19 placeholder names; (C) in Hallmark-stamped files, skip the rules its hook covers;
  (D) its redesign check (`sloplint --before` / `--kept`: links, fields, handlers, headings must
  survive) and per-occurrence waivers with a reason, instead of repo-wide `ignore_rules`.
- **How to check its behaviour**: `node skills/hallmark/scripts/sloplint.mjs <file> --json --tier floor`
  on a clone; the gate list and tiers are in `references/gates.md` (sloplint's `TIERS` map mirrors it).

# Claude Code /goal (2026-11-21)

Reviewed while designing project-level requirements ([docs](https://code.claude.com/docs/en/goal),
needs v2.1.139+). A built-in command, not a skill: `/goal <condition>` (up to 4,000 characters, one per
session) is a session-scoped prompt-based Stop hook. After every turn the small fast model judges the
condition met, not yet met (its reason steers the next turn) or impossible, **from the transcript only**:
it runs no tools and reads no files, so a condition must name the check that proves it ("`npm test`
exits 0"). Restored on resume, removed by `/clear`; `/goal` alone shows condition, turns, time and last
reason. The agent cannot start it; the person types it. Community clone
[jthack/claude-goal](https://github.com/jthack/claude-goal) keeps state in SQLite under `~/.claude`
with pause/resume and a completion audit.

Taken as ideas: write a goal as a verifiable condition with its check; completion judged by someone
other than the worker (ai1's verify gate for deterministic checks). Not reimplemented: ai1 hooks make
no network calls, so ai1 runs no evaluator model of its own; a feature that needs one hands the
condition to `/goal`.

# Project kickoff, clarification and living requirements (2026-11-21)

Reviewed while designing how the agent comes to understand a project, asks what it lacks and keeps it
written. From docs and templates, no code taken.

| Project | What it does | Idea worth taking |
|---|---|---|
| [Spec Kit `/speckit.clarify`](https://github.com/github/spec-kit/blob/main/templates/commands/clarify.md) | Scans a spec against 10 categories marked Clear / Partial / Missing; ranks gaps by impact x uncertainty; max 5 questions, one at a time, each with a recommended option; writes `- Q: → A:` under a dated `## Clarifications` session and applies the answer to its section, replacing contradictions; ends with a coverage table | Coverage status per category, impact x uncertainty, a cap per sitting, a recommended answer, dated Q/A applied where it belongs |
| [GSD `/gsd:new-project`](https://www.mintlify.com/gsd-build/get-shit-done/workflow/new-project) | Open question first, then follow-ups (challenge vagueness, make concrete, surface assumptions, find edges, reveal motivation) with a background checklist instead of a form; gate "ready to write?"; requirements Validated / Active (hypotheses until shipped) / Out of Scope with reason, ids `CATEGORY-NN`, moved between groups at each phase close | Conversation over form; requirement status Active / Validated / Out of scope with reason; brownfield infers Validated from the code |
| [Kiro steering](https://kiro.dev/docs/steering/) | `product.md`, `tech.md`, `structure.md`, generated from the codebase, always loaded | Infer from the repo first, ask only what is left |
| [Cline Memory Bank](https://docs.cline.bot/features/memory-bank) | projectbrief -> product/tech context -> activeContext -> progress | Stable brief kept apart from volatile state (ai1's plans already hold the volatile part) |
| [Agent OS `/plan-product`](https://buildermethods.com/agent-os/v2/plan-product) | mission, roadmap, tech stack; reuses a global tech-stack standard | The person's defaults across projects, so the stack is not asked every time |
| [BMAD analyst brief](https://docs.bmad-method.org/explanation/analysis-phase/) | Section drafts for review, elicitation methods (5 Whys, Jobs-to-be-Done, pre-mortem), explicit assumptions | Draft first for the person to correct; assumptions written as such |
| Community "interview me" skills | `AskUserQuestion` rounds (up to 4 options plus Other, multi-select) writing a spec at the end | Multi-select to scope in and out quickly |

Common trap, as in [Community view](#community-view-2026-11-08): long forms and documents nobody
rereads. Cheap parts worth taking: a deterministic coverage map, few ranked questions, answers dated
and applied where they belong, status changes at plan close.

# Adversarial plan critics (2026-11-22)

Searched when the person asked whether plan and deep tasks should get a nitpicking agent that audits
the idea. The deep builder check only found ambiguity (where a builder would have to guess), not a
wrong premise. Taken the same day, deep only, as the critic half of the
[builder and critic check](/features/sizing.md) (last bullet below); plan tasks get none.

- Community skills (READMEs only, none publish measured results): a fresh read-only reviewer told to
  assume the plan is flawed and find the strongest objection (wrong premise, failure modes, a simpler
  way), kept apart from code review ([adversarial-design-review](https://www.claudepluginhub.com/skills/gocodealone-superpowers/adversarial-design-review),
  [freema, cursor-plugin-cc](https://dev.to/freema/most-code-review-catches-bugs-i-shipped-one-that-argues-with-the-design-1h0h));
  several critics with different lenses (feasibility, scope, security; KISS/YAGNI)
  ([review-plan](https://www.skillsdirectory.com/skills/adamayoung-review-plan), [plan-reviewer](https://www.skills.sh/mblode/agent-skills/plan-reviewer));
  against anchoring, reviewers first get only the goal, requirements and existing system, then the
  proposal ([EpicenterHQ adversarial-review](https://tessl.io/registry/skills/github/EpicenterHQ/epicenter/adversarial-review),
  which then runs an open-ended multi-reviewer consensus with no round cap).
- When: review the plan when re-running the work is costly, the code when it is cheap
  ([gjiang, 2026-04](https://gjiang-economics.github.io/how-i-use-ai/dispatches/reviewing-claude-code/)).
- Against debate: agents drop correct answers for a confident peer's wrong one
  ([Peacemaker or Troublemaker](https://arxiv.org/pdf/2509.23055)); a 2026 preprint with 7-8B models
  finds unguided debate no better and 2.1-3.4x costlier than isolated self-correction
  ([arXiv 2605.00914](https://arxiv.org/html/2605.00914)). Math and QA benchmarks, not plans.
- Together with Superpowers (Haiku reviewers 0/10, review loops churn unless scoped and capped):
  one fresh critic with the main model, one round, a few objections each with a concrete
  failure or simpler alternative, triaged by the main agent - not a debate.
- **Stronger critic (2026-12-06).** Asked whether the critic should run on a model above the
  planner's. Trial: the step 5 brief, unchanged, on two approved deep plans of this repo
  (`seal-any-machine`, `claude-md-drift`), once with Opus and once with Fable. Each found objections
  the other missed; overlap about half. Fable's were more grounded (it measured timings and read the
  code behind the plan) and on `seal-any-machine` it found the most severe one, a security flaw
  confirmed in the built code, that Opus missed; it took about 2.5x the time and 1.5x the tokens.
  n=2, no planted defects, so it is evidence, not proof. Taken: the critic runs on the most capable
  model the Agent tool offers, falling back to the main model; still one critic and one round, since
  a second critic would bring back the multi-reviewer noise above. The per-phase diff reviewer and the
  preflight auditor stay on the main model: they run more often and were not tried.

# Syncing a person's Claude Code config across machines (2026-11-22)

Reviewed for a possible `ai1 config` (a design in progress, not built): the person's CLAUDE.md, settings,
skills and ai1 customizations in a private git repo.

- Per-person tools, each built by hand: dotclaude (push/pull/status; merges JSON files, last write wins
  for the rest; excludes credentials and caches; backups before a pull), claude-kitsync (`~/.claude` itself
  as a git repo, background pull before launching, named remotes for work and personal), claude-dotfiles
  and Brian Lovin's claude-config (repo + install script with symlinks and backups), clsync, and guides
  (Nick Ang: symlinks break when Claude Code recreates `~/.claude` mid-session; doug.is: machine-specific
  settings in a separate file the shared CLAUDE.md imports).
- chezmoi, the general dotfiles manager: copies by default, symlinks opt-in (on Windows they need
  Developer Mode or SeCreateSymbolicLinkPrivilege), templates for per-machine differences.
- For teams, the established pattern is a plugin marketplace (Anthropic docs, Thoughtworks Radar), not
  dotfiles.
- Taken as ideas: managed copies rather than symlinks, `settings.json` by keys, machine-specific files
  apart. Not seen anywhere: committing from the session itself and knowing where each piece belongs;
  that is what ai1 would add. Not taken: a dependency on chezmoi, templates.


# Brainstorming and idea generation (2026-11-28)

Reviewed for the [ideas feature](../features/ideas.md). Read the skill files and the papers' pages.

| Project | What it does | Taken |
|---|---|---|
| [Superpowers brainstorming](https://github.com/obra/superpowers/blob/main/skills/brainstorming/SKILL.md) | Questions before a design doc, approaches with a recommendation | One question at a time, only what changes the decision; goals before options |
| [BMAD brainstorming](https://github.com/bmad-code-org/BMAD-METHOD/tree/main/skills/core-tools/bmad-brainstorming) | ~108 techniques tagged by use, facilitator / partner / ideate-for-me stances, a converge phase with one method per decision | Techniques by kind of problem, diverging apart from converging, ideas logged to resume |
| [Compound Engineering ce-ideate](https://github.com/EveryInc/compound-engineering-plugin/blob/main/skills/ce-ideate/SKILL.md) | Web researcher, 3-5 angles, parallel subagents over fixed frames, "generate many, critique all, explain survivors" | Research before ideas, parallel angles, a reason for each rejection; analogies must share the constraint |
| [STORM / Co-STORM](https://github.com/stanford-oval/storm) | Perspective-guided questions; a moderator raising retrieved material not yet discussed | One unexplored finding per research round |
| [GPT Researcher](https://github.com/assafelovic/gpt-researcher) | Planner, parallel research questions, publisher | Already the shape of the research subagent |

Research on LLM ideas:
- [Si et al. 2024](https://arxiv.org/abs/2409.04109): with 100+ NLP researchers, LLM ideas were judged
  more novel (p<0.05) and slightly less feasible than experts'; ~5% of 4,000 seeds were unique; the
  best LLM judge agreed with humans 53% (humans 56%). -> dedup, pairwise ranking, the person decides.
- [AI Scientist](https://github.com/SakanaAI/AI-Scientist), [SciMON](https://arxiv.org/abs/2305.14259):
  novelty checked against Semantic Scholar/OpenAlex and revised. -> novelty check for scientific ideas.
- [Verbalized Sampling](https://arxiv.org/abs/2510.01171): asking N answers with their probabilities
  gave 1.6-2.1x diversity. -> ideas asked with their likelihood.
- Homogenisation across users and models is reported ([Anderson et al.](https://arxiv.org/abs/2402.01536));
  not checked beyond abstracts.

Free paper APIs: OpenAlex (no key, all fields; $0.10/day shared per IP without a key), Semantic Scholar
(no key, shared pool, 429 often), arXiv (1 request / 3 s), Crossref, PubMed. MCP servers exist
(paper-search-mcp, arxiv-mcp-server) but cost a process per session; ai1 calls OpenAlex and Semantic
Scholar from the CLI instead. Not taken: BMAD's 100-idea target, a 108-technique catalog (a short
one per kind instead), forced brainstorming.

# Production deploys by project phase, active users, maintenance page (2026-11-30)

Reviewed for the design of a phase-aware deploy guard (plan `production-phase`, not decided yet), from
docs and issues; no post-mortems read.

- Phase gating: no tool reads a project's stage. [GitHub Environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
  (required reviewers, wait timer; reviewers only on public repos in Free/Pro/Team; admins bypass by
  default) and [GitLab deploy freezes](https://docs.gitlab.com/ci/environments/deployment_safety)
  (cron windows, `$CI_DEPLOY_FREEZE` fixed at pipeline creation) are rules a person tightens when going live.
- Active users: analytics realtime ([Umami](https://umami.is/docs/api/website-stats-api) `/api/websites/:id/active`,
  [Plausible](https://plausible.io/docs/stats-api)) counts pageviews in the last 5 minutes and misses
  idle users and tracker blockers; an app heartbeat (last-seen per user) or a websocket count is the
  reliable signal; reverse-proxy connection metrics are noise (Traefik v3 has no per-service gauge).
- Maintenance page: zero downtime first (health check + rolling start-first update + rollback;
  [Dokploy](https://docs.dokploy.com/docs/core/applications/zero-downtime) gives 502s without a health
  check, [Coolify](https://coolify.io/docs/applications/deployments/rolling-updates) says it is not
  guaranteed); a page only for deploys that cannot overlap versions: [Kamal](https://kamal-deploy.org/docs/commands/app)
  `app maintenance` / `app live`, Traefik v3.8 `failover` service (file provider only), Laravel
  `artisan down`; a banner minutes before (GitLab broadcast messages).

# One conversation driving work across several repositories (2026-12-01)

Asked after the [conductor plans](../features/sizing.md#conductor-plans-and-grants-since-2026-11-30) shipped,
whether a session should rather load the other repo's rules and edit it directly. Read in the Claude Code
docs (code.claude.com, 2026-12-01, CLI 2.1.319) and engineering write-ups:
- **`--add-dir` + `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`** loads the added repo's CLAUDE.md and
  `.claude/rules`, and flag-added folders bring skills and commands; but "additional directories grant file
  access, not configuration": its hooks, `.mcp.json`, permission rules and env do not load. Editing another
  repo that way silently skips its hooks, so ai1 keeps `foreign-repo` and does not inject the other repo's
  context into the session (decided 2026-12-01: two rule sets in one context, a half emulation, and a lead
  context that grows with the other repo's code). Useful at most for reading and planning.
- **`/cd`** applies the new directory's whole config, one directory at a time. **Subagents** run in the
  launch directory with its config. **Agent teams** are experimental and not available under `-p`.
  **Background sessions** report to the person, not to the session that started them.
- **Only a session started in the repo** (`claude -p` there) loads its hooks, MCP servers and permission
  rules: the `ai1 delegate` model stays. Worth adding: `--permission-prompts none` (2.1.259+, denies instead
  of hanging), `--json-schema` for a structured result, results by reference (branch, path), dependent steps
  run one after another with the decisions so far in each brief. Built on 2026-12-05 (results by
  reference were already in the record: commits, changed files, worktrees), with a read-only subagent
  for exploring the other repo before the brief; see [delegate](../features/delegate.md).
- Anthropic, "How we built our multi-agent research system" (2025-06-13): detailed briefs, isolated
  worker contexts, results by reference, ~15x the tokens of chat, coding parallelizes poorly. Cognition,
  "Don't Build Multi-Agents" (2025-06-12): parallel workers make conflicting hidden decisions; share
  context, prefer one thread. Anthropic, "Effective harnesses for long-running agents" (2025-11-26):
  progress file, commits as checkpoints, verify before done. mabl (2026-04-08, 79 repos): dependency
  graph for merge order, worktree per repo, hooks against edits in the wrong worktree, one human approval
  before merge. GitHub Copilot coding agent: one repository per run.


# Running a long plan through to the end (2026-12-05)

Reviewed for "run a long approved plan without stopping, only at agreed points"; built as
[run-through plans](../features/sizing.md#run-through-plans-since-2026-12-05) on 2026-12-05. Sources read by a subagent on 2026-12-05:
- **ralph-loop** ([anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/ralph-loop), v1.0.1, 2026-10):
  state file `.claude/ralph-loop.local.md` (iteration, cap, promise, `session_id`); the Stop hook re-feeds the
  prompt until `<promise>…</promise>` in the last message or the cap. Unlimited by default; no "blocked" exit;
  early versions without `session_id` blocked other sessions on the same project.
- **Huntley's Ralph** ([ghuntley.com/ralph](https://ghuntley.com/ralph/), 2025-07-14): bash loop, fresh
  context per iteration, `specs/` + `fix_plan.md`, backpressure from tests/types. Failures: duplicated code,
  placeholders, broken trees rescued with `git reset`; a human watches and tunes.
- **Claude Code Stop hooks** ([hooks](https://code.claude.com/docs/en/hooks)): `decision: block` + `reason`
  continues the turn; `stop_hook_active` marks a continuation caused by a hook; Claude Code overrides a Stop
  hook after 8 blocks in a row with no tool call; input carries `last_assistant_message`.
- **Anthropic, effective harnesses for long-running agents** (2025-11-26): fixed JSON feature list, progress
  file, fresh sessions; failures were early "done" and context exhaustion, compaction alone not enough.
- **Codex long-horizon / PLANS.md** (OpenAI): milestones each with its validation; the human steers at
  milestone ends. **Continuous-Claude** (AnandChowdhary): PR per iteration, CI and branch protection gate.
- None has agreed human checkpoints as a first-class thing; they come from milestones, an exit word or PR review.

Ideas for ai1: the exit must not be the agent saying "done" (use the plan's own checklist and
`plan-done`); a separate, deterministic "blocked" exit; scope to the session; a stall cap counting blocks
with no tool call, not long steps. Ruled out for now: a fresh session per step (headless, no consent in
the conversation), `/goal` (a judge model, typed by the person, no checkpoints).

# Subagents and context while running plans (2026-12-05)

Reviewed for "do plans use subagents, should they, what is best for context"; built as
[subagents while planning and building](../features/sizing.md#subagents-while-planning-and-building-since-2026-12-05).
Sources read by a subagent on 2026-12-05 (no source measures a subagent per plan step against inline work):
- **Cognition**, [Don't build multi-agents](https://cognition.ai/blog/dont-build-multi-agents) (2025-06) and
  [Multi-agents: what's actually working](https://cognition.com/blog/multi-agents-working) (2026-04-22): what works
  is read-only search subagents and clean-context reviewers of the diff (Devin Review ~2 bugs per PR, 58% severe);
  parallel writers fail; "writes stay single-threaded".
- **Anthropic**, [multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
  (2025-06-13): ~15x the tokens of a chat (agents ~4x); coding has few parallel subtasks. Subagents return a
  condensed 1-2k-token summary, large output as files. Claude Code docs: stay in the main conversation when
  phases share a lot of context; agent teams ~7x tokens.
- **OpenAI Codex** subagent docs: start with read-heavy work, be careful with parallel writes.
- **Superpowers** subagent-driven development: a fresh context per task and per review; only for independent
  tasks; no quality benchmark (see [Community view](#community-view-2026-11-08)).
- **Context rot**: [Chroma](https://research.trychroma.com/context-rot) (2025-07, 18 models degrade as input
  grows) and [NoLiMa](https://arxiv.org/abs/2502.05167) (ICML 2025: at 32K, 11 of 13 models under half their
  short-context score). HumanLayer's 40-60% utilisation is a heuristic, not a measure.
- **Alternatives**: Anthropic context editing (-84% tokens on a 100-turn eval, vendor-measured); fresh session
  per feature with a progress file ([long-running harnesses](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents),
  compaction alone "doesn't always pass clear instructions forward"); HumanLayer's progress compacted into
  the plan file; Manus' file system as memory.

Taken: reads to an Explore subagent, writes in the main session; one diff-only reviewer per phase (deep);
a `Learned:` line per phase and an offer to `/compact` at phase-end consent stops with a large context.
Left out: a subagent per step, parallel implementers, `/clear` between phases (a new session loses the run).

# Independent pre-flight audits (2026-12-05)

Searched for issue #14 (an audit before a costly or irreversible step).
- Gary Klein's premortem ([HBR, 2007](https://hbr.org/2007/09/performing-a-project-premortem)): imagine it
  failed, each reviewer writes reasons alone before sharing - the guard against anchoring.
- Google SRE launch checklist ([SRE book ch. 27 and appendix E, 2016](https://sre.google/sre-book/launch-checklist/)):
  fixed questions each born from a past disaster, pruned yearly; heavy lists get skipped. Google CRE
  readiness reviews ([2017](https://cloud.google.com/blog/products/gcp/how-sres-find-the-landmines-in-a-service-cre-life-lessons/))
  are judged on live data (pages, real SLOs), not the design doc.
- Cross-Context Review ([arXiv 2603.12123, v2 2026-10](https://arxiv.org/abs/2603.12123)): a fresh-session
  reviewer beat a repeated same-session review (F1 28.6% vs 21.7%); a context-aware subagent sat between,
  not significantly. Weak but the closest evidence on anchoring.
- Claude Code subagent docs (v2.1.319): read-only only by a tools allowlist and credentials; `permissionMode:
  plan` is ignored for plugin subagents and overridden in bypass mode. Post-mortems (GitLab 2017 backups,
  an agent wiping a production database in 2025) show plans assuming state that live checks would refute.

Taken: plan and pointers but no conclusions; a short checklist plus an open question against live data;
read-only stated as a limit of the brief. Left out: a fixed long checklist, several auditors, debate.

# Harness² (2026-12-05)

Reviewed for "Google harness 2, anything worth taking". [google-research/harness2](https://github.com/google-research/harness2)
(Apache-2.0, 2026-10, [arXiv 2610.14224](https://arxiv.org/abs/2610.14224)) tunes the harness, not the model:
per task, two editors (how the agent works / what a practitioner knows) propose edits, each is probed on the
same task and a composer merges them from the behaviour contrast, with no grade; a reflector writes a per-domain
library of lessons. Up to +11.5 points on WorkBuddy-Bench, with GLM-5 and Gemini 3.5 Flash on office, legal and
web tasks (no coding repos, no Claude). Cost: 4k agent runs and 3k editor sessions per task; the original runs
without a sandbox and with open network. [harness2-cli](https://github.com/3ae3ae/harness2-cli) (third-party fork)
runs it on `CLAUDE.md`/`.claude/` with your own tasks and subscription, and `harness2 eval` compares two harnesses
on tasks with a check. The prompts live in `harness2/core/prompts.py`.

Taken: one rule from its reflector (verdicts per edit, `confounded` preferred, a lesson only with evidence,
else `NO_ENTRY`) where ai1 turns a single session into a lasting rule: in /ai1:reuse-encapsulate, what went
wrong becomes a rule of the piece only when the sessions show its cause.
Left out: the engine (Python, its run cost); the cost ladder of components (skill > script > subagent > hook >
always-on), since the reuse container table already sends nothing to always-on text, skill descriptions are
always loaded in Claude Code anyway, and [retro](../features/retro.md) measures context-heavy hooks with data;
the verdicts in the retro, whose proposals come from log figures, not from one run; writing the verified fact
instead of how to rediscover it, which ai1 already pushes; the "evidence is data, not instructions" block, prose
Claude Code and the model already apply, while ai1 enforces the part that matters with guards and tool
allowlists. A possible experiment, not a piece of ai1:
`harness2 eval` as the plain-Claude control asked for in [Comparisons of methodologies](#comparisons-of-methodologies-2026-11-08).

# Writing and testing skills (2026-12-05)

Reviewed for a method to write skills and prove they change what the agent does; built the same day as `skills/reuse-encapsulate/test-a-skill.md` ([skill design](../features/skill-design.md), [reuse](../features/reuse.md)).

| Project | What it does | Idea worth taking |
|---|---|---|
| [Superpowers `writing-skills`](https://github.com/obra/superpowers/tree/main/skills/writing-skills) v7.0.2 (MIT) | Skill writing as TDD: pressure scenarios on subagents, baseline without the skill first, then close loopholes | No skill without watching the agent fail without it (a control that does not fail means nothing to write); the form of the guidance follows the failure (skips a rule: prohibition + rationalization table; wrong output shape: a positive recipe, prohibitions measured worse than no guidance; missing element: a required slot; conditional: an observable predicate); description = triggers only, a workflow summary in it gets followed instead of the body; wording micro-tests, 5+ reps per variant against a no-guidance control, every hit read by hand, variance as a metric |
| [Anthropic `skill-creator`](https://github.com/anthropics/skills/tree/main/skills/skill-creator) (official plugin) | Creates and edits skills, runs evals with and without the skill, a viewer, description optimization | Already a common plugin: point to it for heavy evals, do not ship a second copy |

Where it landed in ai1: the check step of `reuse-encapsulate`, step 6 of `ai1-skill-design` and
behaviour-shaping rules in `core-customize-skill`; `verify-evaluate-llm-prompts` already carries the
repeated-runs and read-every-output part for app prompts.

# Testing before a release (2026-12-24)

Reviewed for the [test feature](../features/test.md) (`/ai1:test-plan-scenarios`), whose method was first
proven in a private project (a skill and two scripts: a planner over a registry of flows and a check that
runs today's tests on the code from before a fix). Ideas taken, no code copied.
- [Playwright test agents](https://playwright.dev/docs/test-agents) (v1.56): a planner explores the app
  and writes a Markdown plan of scenarios, a generator turns it into tests, a healer repairs failing ones.
  Taken: scenarios apart from the tests. Not taken: the healer; community guides warn it can make a flow
  pass while changing what the test proves, which is why here the coder never edits the QA's tests.
- [Testing Trophy](https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications) (Dodds):
  most confidence from integration tests that use the software as people do. Taken: integration first,
  mocks only at the boundaries.
- [Software Engineering at Google, ch. 13-14](https://abseil.io/resources/swe-book/html/ch13.html): test
  state, not interactions; real implementations over doubles; tests sized by what they cost. Taken:
  check the state left behind, levels by cost.
- [Meta ACH](https://arxiv.org/abs/2501.12862) (FSE 2025): tests generated to catch planted mutants, kept
  only when they fail on the fault; about half of them would have been dropped by a coverage criterion.
  Taken: a test proves itself by failing on the bug (`ai1 test catches`, the hand-broken key piece).
- [Testora](https://arxiv.org/abs/2503.18597) (Pradel, ICSE 2026): the pull request's description as the
  oracle for its behaviour changes. Taken: the QA gets the request in the person's words.
- [Mathews & Nagappan 2024](https://arxiv.org/abs/2412.14137): LLM test generators whose oracles are built
  to pass validate bugs and reject bug-revealing tests. Taken: the QA never reads the code, tests come
  from another agent, and a fix's test is run on the old code.
- [Böckeler, Thoughtworks](https://martinfowler.com/articles/exploring-gen-ai.html): review the tests an
  agent writes as closely as its code. Taken: the person sees the scenarios in plain words before any run.
- Neighbours inside ai1 (fit map, 2026-12-24): the one trigger collision is "pruébalo como un usuario"
  with `/ai1:design-review-usability`, settled with a `Not for` in the new description and a line in the
  usability skill; both share `reference/blind-agent.md`. Not watched failing without the skill in a
  fresh agent before writing it (step 1 of the plan, left for the live run).

# Test tiers and what the verify gate leaves out (2026-12-07)

Asked by the person: how repos using ai1 define their tests and whether it could be done better. Not decided
or built; findings only.
- Survey of 20 repos with ai1 on one machine: in 5 the real suite is in `verify`; in 7 a suite exists but
  `verify` is only a type check or compile step (or one sub-package), or empty. The ones left out are the
  slow or environment-bound ones (a test database over a tunnel, a demo app subprocess, a model key;
  one suite 7-11 min with an intermittent mass connection failure). Cause: one tier run in full before
  every stop, and `core-setup-repo` says to leave slow commands out. Behaviour scenarios are used
  (tens of plans with `# Behaviour`). How to recheck: compare `git ls-files` test paths with the folders
  of each repo's `verify` commands.
- Two tiers is the common answer: cheap checks plus tests affected by the edit in the inner loop, the full
  suite once at the integration boundary ([Verification-First](https://se-ml.github.io/agentic_patterns/07-verification-first/),
  [an ADR with four named tiers](https://dougborg.org/katana-openapi-client/client/adr/0012-validation-tiers-for-agent-workflows),
  [Encore on Claude Code hooks](https://encore.dev/articles/claude-code-hooks-backend-checks)).
- Test impact analysis ([Fowler](https://martinfowler.com/articles/rise-test-impact-analysis.html),
  [pytest-testmon](https://pypi.org/project/pytest-testmon/1.2.2), [pytest-impacted](https://pypi.org/project/pytest-impacted),
  `vitest related`, `jest --findRelatedTests`): misses non-code inputs, must always run new or failing
  tests, and the full suite still runs before merge. The verify gate today refuses filtered runs.
- Missing environment: fail by default, skip only on explicit opt-in, report skipped apart from passed
  ([Testcontainers JUnit docs](https://tessl.io/registry/tessl/maven-org-testcontainers--testcontainers/files/docs/junit-jupiter-integration.md));
  a preflight check avoids cascades ([ATK](https://camoa.github.io/dev-guides/testing/atk/atk-preflight/)).
- Flaky tests: rerun only the failed ones and keep "passed on retry" visible
  ([pytest-rerunfailures](https://www.github.com/pytest-dev/pytest-rerunfailures), `--fail-on-flaky`);
  blanket retries hide bugs ([devops.com](https://devops.com/your-ci-retries-are-hiding-real-bugs)).
- The AGENTS.md testing section ([agents.md guide](https://mintlify.com/agentsmd/agents.md/guides/what-to-include)):
  where tests live, how to run one, what must pass for done; stale commands mislead agents.

- Claude Code natively (docs read 2026-12-07): bundled `/verify` and `/run` drive the running app
  *without* tests or type checks and record a launch recipe in `.claude/skills/verify/` or `run-<name>/`
  (a possible source for a suite's `needs`); the hooks guide's test example is an experimental `agent`
  Stop hook running the suite (a model call and a full run per stop); command hooks with `async` /
  `asyncRewake` run in the background and wake Claude on exit code 2, a way to run a slow suite after
  edits without blocking. No tiers, affected-test selection, environment checks or coverage of suites.

- Agentic flows with a paid model (asked 2026-12-07, for a shared multi-tenant engine whose suite mocks
  the model and whose graded conversation tests run only after deploy, against production keys): the
  common split is record/replay cassettes per change at no cost ([evalcraft](https://github.com/beyhangl/evalcraft),
  [Docker cagent](https://www.docker.com/blog/deterministic-ai-testing-with-session-recording-in-cagent/);
  re-record when prompts change), a small budgeted live eval before deploy or nightly, never per PR
  ([Block](https://engineering.block.xyz/blog/testing-pyramid-for-ai-agents),
  [LangChain](https://docs.langchain.com/oss/python/langchain/test/integration-testing)), and production
  monitoring after it. Mapped here: cassettes as a `full` command, a costly `release` tier run only with the
  person's yes and its cost, post-deploy left to [watches](../features/watches.md).

Ideas on the table (not decided): `fast` (+ optional `affected`) per stop and `full` with `paths` and
`needs` at `worktree finish` / `plan-done`; "not run: missing X" never counted as green; a detector of
suites no verify command covers in setup and `ai1 maintain`; a `testing` concept in each project's bundle.

# Guardrails that accumulate (2026-12-24)

How teams turn "this must not be done this way here" into enforced checks (for [repo-rules](../guards/repo-rules.md)).
No published ladder: a rule moves from a doc to code once the doc stops being enough.
- OpenAI, "Harness engineering" (2026-02-11): a short AGENTS.md as index; custom linters and structural
  tests whose messages are remediation for the agent; review findings and bugs become checks. Taken:
  messages that say what to do instead; findings as a trigger.
- Factory, "Using linters to direct agents" (2025-09-05) and Agent Readiness (2026-01-20): the same rules
  on save, pre-commit, CI and in the agent; warn first, error once tuned; pre-commit cuts feedback from
  ~10 min to ~5 s. Taken: one definition at several moments; start as `ask`, promote to `deny`.
- Notion's ESLint ratchet (2025-03-03), Betterer, ArchUnit `FreezingArchRule`, dependency-cruiser
  baselines: existing violations frozen and only allowed to shrink; merge conflicts in the baseline file
  are the recurring pain. Not taken: added-lines-only gives "no new violations" without a baseline.
- Anthropic Hookify (2025-11): rules from the conversation's corrections, markdown files, agent only and
  personal. ai1 already had this (rule-offer); its rules are versioned and now reach commits.

# Checking the person's premises (2026-12-24)

Searched when the person asked that the agent not take what they say for granted, above all in plan and
deep tasks (taken in [sizing](../features/sizing.md)). Figures checked on each page; the ones only a
summary gave were dropped.
- Models build on a false premise unless asked to check: FPBench, "Refining Critical Thinking in LLM Code
  Generation: A Faulty Premise-based Evaluation Framework" ([arXiv 2508.03622](https://arxiv.org/abs/2508.03622),
  2025-08-05), 15 models "heavily relying on explicit prompts for error detection"; longer reasoning hits
  diminishing returns. Taken: the deep skill asks for the premises on purpose, in a section of the plan.
- They agree with the user: Sharma et al., "Towards Understanding Sycophancy in Language Models"
  ([arXiv 2310.13548](https://arxiv.org/abs/2310.13548), 2023-10-20): five assistants consistently
  sycophantic; humans and preference models prefer a convincing sycophantic answer over a correct one "a
  non-negligible fraction of the time". Taken: an objection checked in the code holds until new evidence.
- Ask only when a check flags a problem: ClarifyGPT ([arXiv 2310.10996](https://arxiv.org/abs/2310.10996),
  2023-10-17) asks only when a code-consistency check finds the requirement ambiguous; GPT-4 Pass@1 on
  MBPP-sanitized 70.96% to 80.80% (human evaluation, ten participants). Devin 2.1
  ([Cognition](https://cognition.com/blog/devin-2-1), 2025-05-15) rates its confidence green/yellow/red,
  asks clarifying questions and waits for plan approval only below green; green gives twice the merged-PR
  likelihood of red. Taken: the plan-task sentence is silent unless something is wrong.
- Asking helps, more asking does not: Ambig-SWE ([arXiv 2502.13069](https://arxiv.org/abs/2502.13069),
  ICLR 2026) finds up to 74% gains from interaction on underspecified tasks and models that struggle to
  tell them from well-specified ones; Vijayvargiya, Viswanathan, Neubig, "Asking What Matters"
  ([arXiv 2604.14624](https://arxiv.org/html/2604.14624), 2026-04-16): a trained 8B model resolves 36.80%
  with 3.0 questions against GPT-5's 5.1. Taken: at most one or two questions, false premises first.
- Claude Code itself: its best practices warn of a run that "spent the whole night building on the wrong
  assumption" and offer "Interview me until you could write the spec" on request
  ([docs](https://code.claude.com/docs/en/best-practices)); unofficial captures of its system prompt carry
  a standing "investigate before confirming the user's beliefs" rule. Taken: quick tasks get nothing new.
- Opposite default: OpenAI's GPT-5 prompting guide leans to acting on the most reasonable assumption and
  documenting it. Not checked word for word; it is the plan-task default ai1 keeps (no yes needed).
- Not taken: a refusal in `sizing-gate` of a deep plan without `# Premises` (form check after the design,
  back-filled; the gate's known holes), and a per-turn reminder hook (noise on quick tasks).

# Auditing a decision or a design with a critic (2026-12-25)

Searched for [/ai1:verify-audit-design](../features/verify.md#ai1verify-audit-design-since-2026-12-25).
No study tests critic designs on architecture review itself; the evidence comes from code, reasoning and
summaries.
- Similar skills: laurigates `adversarial-review` (fresh Opus critic per lens, only for high stakes,
  findings with evidence, verdict `sound | flawed`, manufactured objections dropped and listed); phatblat
  `adversarial-review` (proposal cut to one sentence without justification, 3 objections each with
  `file:line`, unmeasured claims listed); addyosmani `doubt-driven-development` (claim and reasoning
  withheld, evidence against kept, two rounds with nothing actionable means it is validating); Anthropic
  `code-review` (one validation subagent per finding); Trail of Bits `second-opinion` (another model
  family, agreement is not proof, a failed run is incomplete). Taken: the one-sentence neutral brief,
  evidence per objection, the fixed verdict, "nothing important" allowed. Not taken: a validator per
  finding (the main session opens the evidence), another model family.
- Self-critique without outside feedback does not fix reasoning (Huang et al.,
  [arXiv 2310.01798](https://arxiv.org/abs/2310.01798)); models favour their own output (Panickssery et
  al., [arXiv 2404.13076](https://arxiv.org/abs/2404.13076)) and agree with the user (Sharma et al.,
  [arXiv 2310.13548](https://arxiv.org/abs/2310.13548)). Taken: a separate critic, never told the
  author's view.
- "A reviewer that's asked to find problems will always find something" (Claude Code best practices);
  CriticGPT ([arXiv 2407.00215](https://arxiv.org/abs/2407.00215)): longer critiques carry more
  hallucinated problems and nitpicks. Taken: at most 5 objections, no style, evidence or it is not one.
- Debate vs vote: majority voting explains most of debate's gains ("Debate or Vote", NeurIPS 2025);
  debate does not reliably beat self-consistency (Smit et al., [arXiv 2311.17371](https://arxiv.org/abs/2311.17371)).
  Taken: two independent critics only for one-way doors, no debate.
- Human methods: Klein's premortem (objections as "it already failed"), Zimmermann's
  [ADR review](https://ozimmer.ch/practices/2023/04/05/ADRReview.html) (missing options, honest
  consequences, the all-praise review), Bezos' one-way and two-way doors (depth by reversibility), SEI
  ATAM (risks tied to quality attributes). The stronger model as reviewer is practitioner evidence only.
