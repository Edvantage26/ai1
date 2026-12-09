---
name: session-delegate-change
description: Session — Have a change to another repository made by a session started in that repository, with its own rules, and relay its questions to the person. Use when ai1/foreign-repo refuses an edit because the file belongs to another repository with ai1, or when the person says "hazlo en el otro repo", "delega el cambio en X", "que lo haga un agente en ese repo", "delegate this to the other repo", "make the change in repo X with its own rules".
allowed-tools: Bash("${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context *)
---

# Delegate a change to another repository

A file of another repository with ai1 active is not edited from this session: that repository has its
own config, hooks, CLAUDE.md, knowledge and skills, and only a session started there applies them.
`ai1 delegate` runs `claude -p` in that repository with a brief you write; the delegated session cannot
ask the person, so it stops and returns its questions, and you relay them.

Reading the other repository's files and knowledge is always fine; do it first to write a good brief.
When it takes more than a few files, hand the exploration to one read-only subagent (Explore): its
path, what you need to know, and to start from its `CLAUDE.md` and `.ai1/okf/index.md`; ask for
conclusions, each with its source (file, concept), not file dumps. This conversation keeps the
decisions, not the other repository's code. A subagent runs with this session's config, not that
repository's (its hooks, MCP servers, permissions and skills do not load), so it reads only: changes
there go through hot edits or `ai1 delegate`.

Repositories allow **hot edits** by default (up to 3 files; `modules["foreign-repo"].hot_max_files` in
their config changes it, `0` turns it off): a small change there is made from this session, under its guards, without delegating, and the refusal
only comes when the change grows past its cap (or touches its main checkout when it works in
worktrees). Its knowledge bundle files do not count toward the cap: ai1 names the concepts of that
repository that describe what you change, and at stop asks to update them and validates its bundle.
Delegate when that happens, when the change is large, or when it needs that repository's
skills, plugins or MCP servers; name in the brief the files already changed from here.

## 1. Write the brief

Get a path with `ai1 fork brief-path <slug>`, run from this conversation's own folder (it answers for the
repository it runs in: after `cd` into the other repository it gives a path there, which its guards refuse),
and write there what the delegated session needs, and only that: it does not see this conversation.

Write it for **that repository's purpose**, not this project's: read what it is for first (its CLAUDE.md,
the overview of its bundle). A shared engine, library or plugin serves many projects: ask for the
capability it lacks, in its terms, and keep what is this project's (names, vocabulary, paths, data) as
this project's data or config, out of its code. The delegated session is told to push back when a task
does not fit its repository.

```markdown
# <the change in one line>

## Task
What to change in that repository and why.

## Context you need
Facts and decisions it depends on, each with its source (file, concept, commit). What was decided,
not how the discussion went.

## Limits
What not to touch; what to leave to the person.

## Done when
How to check it (its tests, an observable result).
```

No secrets. `ai1 delegate` appends how to finish (a validated result: status, question, report; no push; follow that repository's rules).
A one-line change can go inline instead: `ai1 delegate --cwd <repo> "<task>"`.
To design that repository's part of a joint plan instead of changing it, add `--design --joint <the
joint plan.md>` (see "Plans across repositories" in /ai1:sizing-design-before-code).

## 2. Run it

```bash
ai1 delegate --cwd <repo> --brief <path> [--plan <approved plan.md>]
```

When the work belongs to an approved plan, pass it with `--plan`: the grants the person approved for
that repository (push, a deploy command) go with the run, which then does them itself; without them the
delegated run never pushes. Never write in the brief that the person approved something: only `--plan`
carries an approval.

It can take minutes: run it in the background (Bash `run_in_background`) with a timeout longer than the
run's (it prints it; 60 minutes by default, so 3900000 ms), or the tool call cuts it first. The
person does not see a delegated run anywhere: `ai1 delegate list` shows the running ones, and you say
what each is doing. Right after launching, arm the Monitor tool with `ai1 delegate watch` (timeout
1800000 ms; re-arm it when it expires while a run is still going): each line it prints reaches you as a
notification, a status change at once and a heartbeat every 15 minutes (`--every <minutes>`, 0 for none)
with what each run is doing. Tell the person each one in a sentence, so a long run is never silent until
its end; a terminal status still comes with the run's own result. The result is JSON (also saved; `ai1 delegate show <session-id>` prints it again):
`status`, `question`, `summary`, `session_id`, `commits`, `changed_files`, `new_worktrees`, `denied`,
and what that repository's ai1 recorded when the session stopped: `verify` (`passed`, `failed`,
`not-run`, `none`) and `open_plans` (a plan waiting for approval comes back as `needs-input`).
The delegated run inherits this session's permission mode (`--permission-mode` overrides it).
It also runs at the person's default effort and model: for mechanical work (a rename, applying a design
already approved, closing a worktree) pass `--effort medium` or `--effort low` (kept on resume); keep the
default for design, opinion and review. `--model <model>` only when the person asks for one. The JSON you
get leaves out the branch heads at start and lists at most 30 changed files (`show` prints it whole).
Claude Code is started with `claude`; where a plain `claude` is not logged in, pass how to start it
(`--claude-command "<cmd>"`, or `AI1_CLAUDE_COMMAND`): the person's customization below says which, if any.
Without any mode it refuses before starting and recommends `--permission-mode auto`.

One level only: a delegated session cannot delegate or fork. When it needs a change in a third
repository it stops with `needs-input` naming it, and you (the conversation in charge) delegate it.

## 3. Act on the status

| status | What you do |
|---|---|
| `done` | Tell the person what changed there (summary, commits, files, worktrees left to integrate per that repo's rules). If the report says the change also goes to another repository and it is pending, delegate that part too (one level: a delegated session cannot). |
| `needs-input` | Ask the person the `question`, word for word, and wait. Resume with their answer, copied word for word from their message: `ai1 delegate --resume <session_id> "<their answer>"`. Only a verbatim answer reaches that session as the person's own words (`answer_verbatim` in the result), so only it can approve a design waiting there. |
| `blocked` | A guard of that repository refused or asked to confirm `denied`. Tell the person what it wanted to run and why. Only if they say yes to that exact command: `ai1 delegate --resume <session_id> --allow-once "<command>" "<their answer>"`. A refusal (deny) cannot be lifted this way. |
| `failed` | Tell the person what is known (`summary`, `exit_code`); do not retry blindly. |

Resuming a run that left nothing open (`done`, no `question`, no design `ready` in `open_plans`) is a new
request: write in full what to do, quoting the person where it helps. A reply to a question you asked
yourself is not that session's answer; ai1 sends it as a request and a bare yes makes it ask.

A stopped delegation you will not resume (its work was finished another way, or dropped): close it,
`ai1 delegate close <session_id> --because "<why>"`, so `ai1 delegate list` does not keep showing it as
waiting.

A result with `warning` (no permission mode, an older run) usually ends `blocked` at the first write:
resume it with `--permission-mode <this session's mode>` instead of answering the question it asks about
permissions.

A result with `concurrency_warning`: other delegations worked in that repository at the same time and
their commits landed under this one, unchecked by it. Say it to the person with the result, and before any
push run `ai1 verify --cwd <repo>` on the final branch (or have a delegated session run it).

Resume as many times as needed: it is the same delegated session, with its context.

When the work spans several repositories and one step needs another's result (an API, then its
client), run them one after another, never in parallel: each brief carries the decisions and results
so far (branch, commit, path), so no delegated session decides alone what another already settled.

## 4. When the person wants it done here

If the person explicitly says the edit must be made from this session, record their words:
`ai1 delegate allow <repo> --because "<their words>"`; edits to that repository are allowed for the
rest of this session. Never run it without that explicit request.

## Fixed rules

- Never edit a file of another repository with ai1 from this session by another route (shell, scripts) to avoid the refusal.
- Relay the delegated session's questions to the person word for word; never answer them yourself.
- `--allow-once` and `ai1 delegate allow` only after the person's explicit yes to that exact action or repository.
- The delegated session does not push; pushing stays the person's decision.

## Customization

This project or the person may add their own rules below; they never override the fixed rules. If no `## ai1 customization` section follows, run `"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context session-delegate-change` and apply what it prints.

!`"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context session-delegate-change`
