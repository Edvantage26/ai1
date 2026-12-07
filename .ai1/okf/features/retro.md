---
type: Component
title: ai1 retro (project skill of the ai1 repo)
description: ai1-retro reads every repo's decision log on this machine (ai1 log --all) and proposes fixes to ai1 - errors, likely false positives, slow or context-heavy modules - without showing hook problems in other repos.
tags: [retro, observability, skills]
resource: .claude/skills/ai1-retro/SKILL.md
sources:
  - id: log-command
    resource: src/cli/log-command.mjs
    title: ai1 log --all
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-07T08:24:26Z'
---

Built 2026-11-09. A **project skill** (`.claude/skills/ai1-retro/`), so it exists only in this repo
and does not ship with the plugin: the person asked that hook problems never show up in the repos
ai1 is used in. Idea from Matt Pocock's `retro` skill ([prior art](../decisions/prior-art.md)).

# How it works

1. `node bin/ai1 log --all --since 168 --json` (a week; the installed `ai1` may be older): every
   `decisions-<hash>.jsonl` in every ai1 state dir, named by its `.repo` sidecar, summarized per repo
   and module - runs, decisions, ms, characters, `errors` by signature, `rules` behind asks, and
   `asks` answered (approved / refused / unknown).
2. Ask outcomes come from the session transcripts (`~/.claude/projects/*/<session>.jsonl` and its
   `subagents/`): the `tool_result` of the asked call is `refused` when Claude Code says the person did
   not want to proceed, `approved` when the tool ran (even if it then failed), `unknown` without a
   transcript. Counted per module and tool call. The same transcripts give what the agent did after
   each Stop block (`afterBlocks`: bundle / file / command / read / nothing), and each line carries
   its ai1 `version` and, where a module has several situations, its `reason`
   ([decision log](../architecture/decision-log.md)).
3. `node bin/ai1 retro` writes the same summary plus a digest of the sessions with most friction
   (blocks, refusals, asks, `bypass-*` reasons) to a local folder; the skill splits them among read-only
   subagents to find why (a block answered "nothing to record", a guard worked round, a person who
   approved twice), then checks each finding against the current code, since digests come from older
   versions too.
4. The skill sorts findings (errors; 5+ asks with 80%+ approved; often refused; avg above 20 ms;
   chars per run on SessionStart/UserPromptSubmit; never fires; Stop blocks mostly followed by
   `nothing`; findings only in old versions), shows a table and proposes fixes with a test, applying
   none without a yes. Nothing from other repos goes into anything public.

Checked on synthetic logs (2026-11-09): an error, a 7/7-approved rule and a slow, heavy recall all
surfaced. The first retro of real sessions on this machine (2026-12-07, 128 conversations of 19 repos read
with the digest by hand, then checked against v0.83.0) is what `ai1 retro`, the outcomes of Stop blocks,
`reason`, `version` and the 90-day history were built from. Logs and history expire after 90 days unused.
