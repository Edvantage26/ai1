---
type: Feature
title: delegate feature (foreign-repo, ai1 delegate, /ai1:session-delegate-change)
description: An edit to a file of another repository with ai1 active is delegated to a claude -p session started there, so its own rules apply, unless that repository allows small hot edits or the person says to do it here, and then its guards and verify apply from this session; the delegated session knows it is delegated, stops and returns its questions, and is resumed with the person's answer.
tags: [delegate, foreign-repo, cross-repo, claude-p, submodules, hot-edits]
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-09T15:36:38Z'
---

# What it does

- **Detection (module `foreign-repo`, PreToolUse on Edit/Write/MultiEdit/NotebookEdit/Bash).** For each
  path a call changes (file tools; for Bash, what the command line tells: redirections, `sed -i`,
  cp/mv/rm targets; inline scripts are not read), the owning repository is found from the `.git` entries
  on disk (`src/core/owning-repo.mjs`): `launch` (the launch repo or one of its linked worktrees),
  `submodule` (of the launch repo, nested too) or `foreign`.
  - Foreign with ai1 and `features.delegate` on **in that repo**: **deny** (kept in bypass mode), naming
    the repo and `ai1 delegate --cwd <repo> ...`, unless that repo allows hot edits or the person allowed
    it here (below). Reading is never refused.
  - Foreign without ai1: one line of context per repo and session (read its CLAUDE.md).
  - Submodule of a launch repo with ai1, or the launch repo: nothing.
  - **Subagents (Agent/Task, since 2026-12-06).** A subagent shares the launch session, so in another
    repo it would get only hot edits and none of that repo's session-start rules, skills or plugins. A
    launch whose prompt names a path of a foreign repo with ai1 and delegate on, not allowed here, is
    refused with the way to delegate, unless its `subagent_type` is read-only (`Explore`, `Plan`; no type
    counts as general-purpose). Paths are the absolute, `~/` or drive paths the prompt names.
  - **Reading through the shell.** A Bash command that runs in (`cd`, cwd, `git -C`) or names a path of a
    foreign repo with its own bundle gets the same pointer to its `index.md` as a Read of one of its files
    (`describeForeignRead` of okf-file-context, same seen-state, once per repo and agent, so a subagent gets
    its own). Seen 2026-12-06: the subagents of a client repo read the engine repo only with
    `cat`/`sed`/`grep`, and the Read-only pointers never reached them.
- **The edited repository decides** (`decidedByTarget` in `src/core/module-index.mjs`): the dispatcher runs
  the module whatever the launch repo enables, and also where the launch directory has no ai1 at all
  (`runTargetDecidedModules` in `src/core/hook-dispatch.mjs`; every other module stays off there, as
  before). With no launch project, a submodule that has its own ai1 counts as foreign. Needs the plugin
  enabled for the person (user settings), not only in the launch repo.
- **"Do it here".** Only when the person says so: `ai1 delegate allow <repo> --because "<their words>"`
  allows edits to that repo for the rest of the session (state keyed by the session id; written through
  the stable launcher, so it lands in the plugin data folder the hook reads). Since 2026-11-28 the allow
  covers the repo's main checkout and all its worktrees, and that repo's guards apply (below); before,
  an allowed repo got none of its own rules, the least safe route of all.
- **Its guards from here** (`src/delegate/target-guards.mjs`), for an allowed or hot-edited repo: its
  `repo-rules`, its `config-guard` and, when the launch folder does not run `danger`, its `danger` with
  its `ignore_rules`, all read from its **main checkout's** config (a branch cannot loosen them). They
  apply to the files a call changes there and to the commands it runs there (the call's cwd, a `cd <dir>`,
  `git -C <dir>`): its bash rules (pnpm, migrations, `--no-verify`) matter most for commands. Their asks
  carry `keptUnattended`, so `relaxAskForPermissionMode` keeps them in bypass/auto like danger's.

# Hot edits

On by default: up to 3 files (`DEFAULT_HOT_MAX_FILES`) in any repo with ai1 that says nothing;
`modules["foreign-repo"].hot_max_files: <n>` (main checkout) changes the cap, `0` turns hot edits off.
Decided by the person on 2026-11-28 ("no quiero estar pensando eso, algo por defecto"); the first
version that day was opt-in (3 written only in new `ai1 init` configs), which left every existing repo
delegating. Every edit that touches such a repo records the session's permission mode, so a later
delegation (past the cap, or from its main checkout) inherits it. Then, from a session launched elsewhere:
- An edit there goes through under its guards, without delegating. The first one per repo and session
  adds one line: read its CLAUDE.md and `.ai1/okf/index.md`; its skills, plugins, MCP servers and
  session-start rules do not apply here (delegate if the change needs them); run `ai1 verify --cwd <tree>`
  before finishing. A context line, not a deny-once: a deny cannot prove the read.
- **Cap**: distinct files changed there this session (state `delegate-hot`, keyed by main checkout, no
  git in PreToolUse), not counting its `.ai1/okf/` files: the knowledge follows the change. One more than `hot_max_files` is refused with the files already changed and
  `/ai1:session-delegate-change`. A hook cannot judge task size; it can count.
- **Worktrees**: if that repo has the `worktrees` feature, its main checkout is refused with how to create
  a worktree there (`cd <repo> && ai1 worktree create <name>`, commit, `ai1 worktree finish` from there).
- **Its knowledge** (since 2026-11-28): `foreign-repo-context` (PostToolUse Read/Edit/Write/MultiEdit,
  `decidedByTarget`) names, for a file of any other repo with ai1 and a bundle, the concept of that repo
  that describes it (its own file map, `src/delegate/target-knowledge.mjs`), once per concept; on an
  edit it asks to update it. It complements `okf-file-context`, which names only that repo's bundle.
- **At stop** (module `foreign-repo-upkeep`, Stop, `decidedByTarget`, so also where the launch folder
  has no ai1, verify or okf), for files changed there from this session (hot or allowed), each asked once:
  a changed file (not of its bundle) newer than the last passing `ai1 verify --cwd <its working tree>` in
  the transcript; its bundle changed and the OKF validator reports ERRORS (`runBundleValidator`, as
  okf-upkeep does for the launch bundle); a changed file described by a concept there that was not changed. `ai1 verify --cwd <dir>` runs the verify
  commands of `<dir>`'s repo; `verify-gate` does not count it as a run of the launch repo.
- A person's `ask` for a hot edit records its files even if the person declines (minor, not handled).

# ai1 delegate (src/delegate/delegate-session.mjs, src/cli/delegate-command.mjs)

- `ai1 delegate --cwd <repo> (--brief <file> | "<task>")` runs `claude -p --output-format json
  --session-id <uuid>` in that repository, with the brief plus a fixed protocol (follow that repo's
  rules, do not push, finish with status `done` or `needs-input` and the question). Since 2026-12-06 it
  also says: a plan step that says push or deploy is not an approval (only `--plan` grants are; seen that
  day, a run pushed the engine and a plugin and deployed with no push grant, on the step's words); the
  repository has its own purpose, so a task that brings in something specific to the calling project is
  built in the general form (that project's data or config) or stopped with needs-input; and a change its
  rules send to another repository (a plugin, a client) is named in the report, done or pending. The skill
  asks the brief to be written for the target's purpose (read its CLAUDE.md and overview first), and on a
  `done` that leaves another repository pending, to delegate that part too. Before that, a shared engine's
  genericity held only because its own CLAUDE.md said it (2026-12-06 review of a client's delegations: a
  client name in one comment, client paths in two scripts' help, from briefs written in client terms). Since
  2026-11-15 it also says: check early that you can write and run what the task needs and stop at the
  first denied tool (a run without permissions read the spec and the plan before stopping, ~1 USD
  each); `.ai1/work/` is local and not committed (a brief asked to commit a file there); and the
  report is whole, never "my earlier report" (`claude -p` returns only the last message, and a resumed
  run once answered with a pointer to an earlier one, losing the report). A resume repeats that last rule.
- **Unattended and structured** (2026-12-05, from the [prior art](../decisions/prior-art.md#one-conversation-driving-work-across-several-repositories-2026-12-01)):
  start and resume pass `--permission-prompts none` (a prompt nobody can answer is denied at once, not
  left hanging; the denial shows in `permission_denials`) and `--json-schema DELEGATE_RESULT_SCHEMA`
  (`status` done | needs-input, `question`, `report`). Claude Code validates it and returns it as
  `structured_output`; with a schema, `result` holds that JSON, so the old `AI1-DELEGATE:` status line
  in free text is gone. Checked with a real run (CLI 2.1.319): a Write denied in the default mode came
  back as `needs-input` with its question, `permission_denials` filled. Needs Claude Code 2.1.259 or
  later; an older one exits with `unknown option`, and the failed result says to run `claude update`.
  `CLAUDE_PROJECT_DIR` is set to the repo so its hooks resolve there, and `AI1_DELEGATION=<session id>`
  tells that repo's ai1 it runs a delegated session (since 2026-11-28): modules marked `personOnly` in
  `src/core/module-index.mjs` (issue-offer, rule-offer, customization-check, config-sync-start,
  storyboard-reminder, maintenance-reminder, reuse-check) stay silent there, nobody is watching;
  and `delegate-report` (Stop) writes `delegations/<id>.report.json`: `verify` (`passed`, `failed`,
  `not-run`, `none`, from the transcript) and `open_plans` (this session's unfinished plans).
  `ai1 delegate` deletes that file before each run and merges it into the record after (a separate file,
  so the child and the CLI never overwrite each other). Claude Code is started with
  `claude`, or the command given with `--claude-command` / `AI1_CLAUDE_COMMAND` (a resume reuses it). A
  plain `claude` launched from a tool call may not be logged in (seen 2026-11-15: "OAuth session
  expired"); the command a machine needs (a wrapper that logs in its account) goes in the person's skill
  customization, never in the plugin ([host tooling stays out](../decisions/host-tooling-out-of-plugin.md)).
- The permission mode is inherited from the calling session (recorded by `foreign-repo` from the hook
  input on any edit of another repo with ai1 and on the Bash call that runs `ai1 delegate` itself, by
  name or full path), `--permission-mode` overrides it. Recording it only on edits left a delegation
  decided up front (the change needs the other repo's skills, nothing touched there first) in the
  default mode, with the "no permission mode" warning (issue #12, 2026-11-30). Hooks run in every mode, so the repo's guards always apply.
  The mode and the "do it here" allows are keyed by the **session id only**: the CLI runs from a Bash
  call, where `CLAUDE_PROJECT_DIR` is not set and the folder may differ from the launch root the hook saw.
  Keyed by launch root (v0.40-v0.41) the CLI never found the mode, and a delegated run started without
  permissions and stopped asking for them (seen 2026-11-15, 1.07 USD for nothing). Without any recorded
  mode a `claude -p` run uses the default mode, where tools outside the repo's allow list are denied.
  Such a run carries a `warning` in its result; `--resume ... --permission-mode <mode>` resumes it with a
  mode (before v0.42.2 the option was ignored on resume, another blocked run).
- **Claude Code's auto-mode classifier** (seen 2026-11-30 in a chain of real sessions across four repos,
  all in auto): it, not ai1, caused most stops. It trusts only the repo the session started in, so a push
  or commit into another repo is denied; it does not believe an approval written in a brief or a tool
  description ("user approved" was denied twice); it denied `ai1 worktree finish` (a local merge) and a
  commit chained with it in a delegated run, which then ended `done` with `denied` and its question
  climbed every layer back to the person. ai1 cannot change it at runtime: the person's `autoMode`
  settings can (`claude auto-mode config|critique|defaults`; `"$defaults"` as the first item keeps the
  built-in rules and appends, without it a section replaces them), and a child run's command line
  (`--allowedTools`). To find it in transcripts: tool results starting "Permission for this action was
  denied by the Claude Code auto mode classifier".
- **Plan grants, mode and one level** (2026-11-30, [conductor plans](sizing.md#conductor-plans-and-grants-since-2026-11-30)):
  `--plan <approved plan>` carries the grants of that plan for the target repo (`--allowedTools` before
  `--output-format`, so the variadic option never swallows the prompt; the push in the protocol instead of
  "Do not push"); the plan's `permission_mode` counts as given. With no mode at all `ai1 delegate`
  refuses before starting (`NO_PERMISSION_MODE_REFUSAL`, auto recommended); the after-the-fact warning
  stays only for resumed older records. The record is saved as `running` before the run (`plan_path`,
  `grants`, `timeout_minutes`), `delegate-report` adds `grants_used` from the child's transcript, and
- **`ai1 delegate watch [--every <minutes>]` (since 2026-12-06, `src/delegate/delegate-watch.mjs`):** for
  the conversation in charge to arm with Claude Code's Monitor right after launching: one stdout line per
  status change of the runs it launched (records carry `caller_session_id`), and every 15 minutes (0: none) a
  heartbeat per running run (minutes running, minutes since its transcript changed, its last tool call);
  it polls the records every 30 s and ends when none of its runs is running. Each line reaches the
  conversation as a notification and the skill relays it to the person. Why: the person reported that from
  the conversation that delegates everything they heard nothing until the end of long runs; the background
  Bash call notifies only when the run ends. Records written before it have no caller and are not watched.
  `ai1 delegate list` shows the machine's delegations with minutes since their last activity. The CLI
  prints the run's timeout to stderr: a background Bash call (30 minutes by default) killed a 60-minute
  run on 2026-11-30 (exit 137). Under `AI1_DELEGATION`, `ai1 delegate` and `ai1 fork` refuse
  (`ONE_LEVEL_REFUSAL`): the child hands the need back with `needs-input`.
  Since 2026-12-07 every start and resume also prints, with the timeout notice, the line to arm it: a
  conversation that loaded the skill before `watch` existed keeps its old text, and a run launched after the
  release went unwatched.
- **`--allow-once` reaches Claude Code too (since 2026-12-07):** the resume also passes the confirmed subject
  as `--allowedTools` rules (`allowOnceToolRules`: the whole command and each simple command in it; a file
  path, Edit and Write). Before, it lifted only ai1's guards: Claude Code's own prompt (auto mode's
  classifier) stayed a denial under `--permission-prompts none`; a confirmed `rm venv` was denied twice and the
  conversation in charge ended up doing the rest of the step itself.
- **`ai1 delegate close <id> --because "<why>"` (since 2026-12-07, `closeDelegation`):** a stopped run
  (blocked, needs-input, failed, done) that will not be resumed gets status `closed`, with `closed_from` and
  `closed_because`; a running one is refused, and a closed one cannot be resumed. The skill asks the
  conversation in charge to close what it finished another way or dropped. Why: a run left `blocked` after the
  conversation in charge finished its step itself kept showing as waiting in `ai1 delegate list`.
- **A brief written into the other repo (since 2026-12-07):** `ai1 fork brief-path` answers for the repo it
  runs in, so after `cd` into the target it gives a handoff path there, which `foreign-repo` refuses (main
  checkout of a repo with worktrees). The refusal for a `.ai1/work/handoffs/` path now says to run `brief-path`
  from the conversation's own folder; the skill says it too. Seen that day: an agent did that, blamed the
  guard, wrote its briefs to /tmp and offered a personal rule to keep doing so.
- **Leaner runs and results (since 2026-12-07):** `--effort <low|medium|high|xhigh|max>` and `--model` go to
  `claude -p` and are kept in the record for resume (a wrong effort refuses before anything runs); the skill
  lowers the effort for mechanical work only. The JSON printed to the caller (`compactRecordForCaller`) drops
  `start_snapshot` and caps `changed_files` at 30 with their count; the saved record and `show` keep all. Measured
  that day: 4 to 11 KB per result, 36 KB with 660 changed files; a design run, 28 turns and ~50k output tokens.
  `--bare` was ruled out: it skips hooks (no ai1 in the target), CLAUDE.md discovery and subscription auth.
- **A relayed yes can approve (since 2026-12-07):** `--resume` checks the answer against the person's last
  message in the calling session (`isPersonAnswerVerbatim`: its transcript, spaces aside, harness entries
  starting with `<` skipped) and records `answer_verbatim`; only then it sets `AI1_PERSON_ANSWER` for the run, and
  `sizing-approval` there judges those words instead of the whole resume prompt. Seen that day: a relayed
  "Si adelante" arrived wrapped in the resume text (long, with "before") and did not approve the delegated
  session's design; the conductor fell back to copying the approval into a joint plan. A paraphrase never
  counts: the conductor cannot approve for the person.
- **Only something open takes an answer (since 2026-12-09):** a run is waiting on the person when it stopped
  with a `question`, `blocked`, or with a design `ready` in `open_plans`; then the resume says "Your question
  was: ... The person answered: ...". Otherwise the resume is "a new request from the caller", is never
  verbatim (no approval), and a bare yes or no makes the session ask what is wanted. Seen that day: a finished
  run resumed twice with only "Sí, actualízalo", the person's reply to a question the conductor had asked
  itself, and both times it updated something from its own report instead.
- **End to end with plan grants** (2026-11-30): two throwaway repos, the engine a clone of a local bare
  remote with a repo rule that asks on `^git push`; a plan with `- engine: push main`, approved with
  `recordGrantApproval`; `ai1 delegate --plan` run from the worktree's `bin/ai1` with
  `--claude-command "<wrapper> --plugin-dir <worktree>"`, the repos' `.claude/settings.json` disabling
  the installed `ai1@ai1` and `CLAUDE_PLUGIN_DATA` set to the `--plugin-dir` copy's data folder
  (`~/.claude/plugins/data/ai1-inline`), so the CLI and the child share state. Result: the child pushed
  `main` by itself (`grants_used: ["engine: push main"]`), `git push origin HEAD:dev` came back in
  `denied` (the repo rule's ask), status `done`, ~2 minutes.
- **The prompt goes after `--`** (issue #13, 2026-11-30): a brief that is a plan.md starts with its `---`
  frontmatter, and `claude` read it as an option (`error: unknown option '---...'`, exit 1, "claude exited 1
  without a JSON result"). It looked like `--plan` failing because that is when the brief was the sub-plan
  file. `--` also ends the variadic `--allowedTools`. A session started on an older ai1 runs its own CLI
  version (the launcher prefers `AI1_PLUGIN_ROOT`), which ignores options it does not know, such as `--plan`.
- **Status:** `done` / `needs-input` from `structured_output` (a status outside the schema counts as none); `blocked` when `permission_denials` is not
  empty and the agent did not finish (in `claude -p` a hook `ask` counts as a denial in every mode,
  checked 2026-11-15); `failed` for a crash, `is_error`, no JSON or no structured result (the turn limit).
- **Design sessions** (since 2026-11-28): `--design --joint <joint plan.md>` replaces the change
  protocol with a design-only one (`buildDesignProtocol`): read that repo's CLAUDE.md and bundle, write
  its part as a sub-plan in its main checkout (`size: plan`, `status: ready`, `parent`, `contract`
  hash), change no code, stop if that folder exists, report objections to the contract and impacts on
  other repos. The record gets `design_for`; `delegate-report` adds `parent` and `contract` to
  `open_plans`. See [joint plans](sizing.md#joint-plans-across-repositories-since-2026-11-28).
- **Result:** JSON on stdout and saved in ai1's state directory (`delegations/<session>.json`), so
  `--resume` and `show` work from any folder: status, question, summary, session_id, commits (any branch, since the run started),
  changed_files (commits plus uncommitted, worktrees included), new_worktrees, verify, open_plans, denied, cost.
  **Concurrent delegations (since 2026-12-06):** when another delegation to the same repository (same main
  checkout) overlapped the run (still running, or updated after it started), the result adds
  `concurrent_delegations` (session, status, brief, their known commits) and `concurrency_warning`: their
  commits landed under this run unchecked by it, and before any push `ai1 verify --cwd <repo>` runs on the
  final branch (the skill says it to the person). `commits` is not filtered: git does not tell which session
  made a commit, and either record may list the other's. Seen 2026-12-06: a review run reported green tests
  on a main that a parallel build run had moved meanwhile.
  `summary` is the structured `report` (the result text when there is none), whole up to 12000 characters (then its start
  is cut and marked `[...]`); it was the last 2000 until 2026-11-28, which cut the first sentence of a
  design report.
- **Resume:** `ai1 delegate --resume <id> "<answer>"` continues the same session (`claude -p --resume`).
  `--allow-once "<command>"` grants a one-time allow that `danger` and `repo-rules` honour once in that
  session for that exact command or file; it lifts an **ask** only, never a deny.
- Skill `/ai1:session-delegate-change`: write the brief, run in the background, relay questions word
  for word, `--allow-once` and `allow` only after the person's explicit yes.
  Since 2026-12-05 it also says: explore the other repo with one read-only subagent (Explore) when it
  takes more than a few files, asking for conclusions with sources, so the conversation in charge keeps
  the decisions and not that repo's code (a subagent loads this session's config, not that repo's, so it
  only reads); and steps that depend on another repo's result run one after another, each brief with the
  decisions and results so far (branch, commit, path), never in parallel.

# Submodules (superprojects with one config)

`listFilesChangedSinceBase` (`src/core/session-base.mjs`) lists a changed submodule by its own changed
files, with the path from the top repo, nested submodules too (depth 3), against each submodule's HEAD
at session start (recorded with the session base from `git submodule status --recursive`, only where
`.gitmodules` exists). So verify-gate, storyboard-reminder, later-upkeep and okf-upkeep see changes
inside submodules. Fallbacks: no record, the commit the parent recorded; base commit missing locally,
the submodule path; not initialized, skipped. A repo without submodules gets the plain git lists.
Untracked files not ignored in a submodule (an un-ignored `venv/`) are listed and slow the Stop hook.

# Validate

- `node --test test/owning-repo.test.mjs test/foreign-repo.test.mjs test/delegate.test.mjs test/submodule-changes.test.mjs`
  (tags `[foreign-repo-hot-edits:S1-S5]` for target guards, hot edits, worktree and verify, delegated sessions).
- `ai1 verify --cwd <a repo with ai1>` prints `verify green (...) in <repo>` (checked 2026-11-28).
- **End to end with real sessions** (2026-11-28, two throwaway repos "client" and "engine", the engine's
  CLAUDE.md saying every change must be generic):
  - `ai1 delegate --design --joint` against a contract with a client-specific field `acme_greeting`: the
    engine session objected citing that CLAUDE.md rule, proposed `tenant_options.greeting`, wrote no
    sub-plan for a contract its repo forbids, ended `needs-input` with the right question and named the
    impact on the client.
  - A real `claude -p` session in the client asked to change the engine (`hot_max_files: 3`, worktrees
    on): main checkout refused with the worktree command, worktree created there, the "Hot edit" line
    received with the exact `ai1 verify --cwd`, verify green; `worktree finish` stopped on dirty files of
    the engine's main checkout (below).
  - How to run it: write every file of the throwaway repos **before** their `.ai1/config.json` (once it
    exists, foreign-repo rightly refuses this session's edits there), disable the installed plugin in
    their `.claude/settings.json` (`"ai1@ai1": false`), start sessions with `--plugin-dir <ai1 checkout>`
    (through the account wrapper), and run the CLI with `AI1_PLUGIN_DATA`/`CLAUDE_PLUGIN_DATA` set to
    `~/.claude/plugins/data/ai1-inline`, the data folder of a `--plugin-dir` plugin, so CLI and hooks
    share state.
  - Found and fixed: the summary cut above; `started_at` taken after the run; `listUncommittedPaths`
    went through `tryGit`, whose trim ate the leading space of the first `git status --porcelain` line,
    so `worktree finish` named `ai1/config.json` and could miss an allowed dirty path.
  - Seen, not a bug: a delegated session's ai1 runs its session-start migrations in the target's main
    checkout (a config without `version: 2` is rewritten), leaving uncommitted files there; a repo set up
    with `ai1 init` has nothing to migrate.
- End to end: `ai1 delegate --cwd <temp repo> "<task that commits a file>"` returns `done` with the commit
  (done 2026-11-15, about 0.4 USD).

# Not covered

- Shell edits the command line does not show (inline scripts, `cd ../x && ...` resolved later).
- Live questions while the delegated session waits: see the Agent SDK idea (not built).
- Each delegated change is a new session: one-line edits pay the same.
- A launch repo's own rule against touching the other repo (e.g. a CLAUDE.md line "do not modify repo X
  from here, describe the change") wins silently: the agent never tries an edit, so `foreign-repo` never
  fires and nothing offers delegation; it hand-writes the change to the other repo's conversation instead.
  Seen 2026-12-06 in a client repo (rule older than this feature). Check: `isFeatureEnabled('delegate',
  config)` from `src/core/features.mjs` on the target's config (on by default in v2), then grep the
  launch repo's CLAUDE.md and bundle for such a rule.
- A subagent whose prompt does not name the other repo's path (only its name, "the engine repo") is not
  caught at launch; it still meets the hot-edit cap. Check: `ai1 delegate list` shows no session in the
  target, and the launch session's `subagents/*.jsonl` show the target's paths.
- Shell reads through paths the command does not spell out (a variable, `cd ../x`) get no bundle pointer.
- Git run in another repo is not an edit: `cd <repo> && git commit` / `git push origin <sha>:main` goes
  through unless that repo is hot-edited or allowed (only then do its guards see the command). Seen
  2026-12-06: one client-repo conversation had pushed commits of the engine repo's worktrees to its main
  for two weeks. Check: in the launch transcript, Bash calls with `cd <other repo>` and `git push`.
- In the delegated session, a guard's ask still ends `blocked` (in `claude -p` an ask is a denial) and
  the status still comes from the model's text line; `delegate-report` only adds facts beside it.
- Hot edits do not bring the target's skills, plugins, MCP servers, sizing or session-start rules: those
  need a session started there.
- Knowledge of the target in hot edits: its concept per file, validation and pending concepts are
  covered (`foreign-repo-context`, `foreign-repo-upkeep`); its overview/index structure checks and
  memories (okf-upkeep 3 and 1) are not: a delegated session gets them.
- Not used yet, available in Claude Code 2.1.319 (`claude --help`, 2026-11-28): `--bg` with
  `claude agents --json` / `attach` / `logs` / `stop` (background sessions a person can attach to),
  `--json-schema` (structured result), `--permission-prompts host` with `--permission-prompt-tool`
  (live permission relay; whether hook asks go through it is untested), `--max-budget-usd`,
  `--output-format stream-json`.

See [hook runtime](../architecture/hook-runtime.md), [session fork](session-fork.md), [verify](verify.md).
