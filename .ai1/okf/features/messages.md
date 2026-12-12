---
type: Component
title: messages feature
description: /ai1:messages-draft-message drafts a message to a contact of the project - who they are from the bundle (.ai1/okf/people/contacts.md, committed), the person's own relation and tone from .ai1/local/contacts.md - shows it and sends only through the tool the person names; ai1 contacts.
tags: [messages, contacts, skills, cli]
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-12T11:53:00Z'
sources:
  - id: contacts
    resource: src/messages/contacts.mjs
    title: Contacts parsing and join
  - id: skill
    resource: skills/messages-draft-message/SKILL.md
    title: /ai1:messages-draft-message
  - id: tests
    resource: test/messages.test.mjs
    title: Tests
---

Built 2026-11-18 ([decision](../decisions/person-in-project.md)). The person wanted a skill to send a
message or an email with what is known about each contact and their relation with them, per project
("cada proyecto puede tener sus personas de contacto").

- **Contacts files**: markdown, one `## <Name>` section per contact, optional `email:` and `role:`
  lines, free notes. The shared one is a concept of the bundle (`.ai1/okf/people/contacts.md`, type
  `Stakeholders`); the person's is `.ai1/local/contacts.md` ([person within a
  project](../architecture/person-project-scope.md)). `loadContacts` joins them by name,
  case-insensitive, CRLF or LF.
- **`ai1 contacts [<name>] [--json]`** prints each contact with `project:` and `you:` notes.
- **The skill** finds the contact, drafts in their language and the person's tone, never invents facts,
  shows the draft, and sends only through a tool the person's customization names, after a yes to that
  text. ai1 itself sends nothing ([host tooling stays out](../decisions/host-tooling-out-of-plugin.md)).
  Before creating the shared file it asks whether the repo is public: contacts never go into a public
  repository (ai1 cannot tell without the network).
- **Pending questions and requests (2026-12-12)**: `ai1 contacts` adds to each contact the ids of the
  questions and requests still pending with them (what each request blocks); `question add --ask` resolves the name against these contacts. When writing to a contact, the skill lists the questions and requests
  whose `ask` is that contact (`ai1 okf project question list --ask <name>`), offers to include them
  numbered and self-contained, and when the reply comes writes each answer into its concept and
  `question answer` (each request `done` or `cancel`), telling the person what was built on an assumption the answer contradicts. See
  [questions and requests by who to ask](okf.md#questions-and-requests-by-who-to-ask-2026-12-12).

No hook: the feature only ships the skill and the command; switching it off hides the skill.

# Validate

`node --test test/messages.test.mjs`: parsing, the join (shared + personal, case and CRLF), the CLI
filter. A real session drafting a message was not run (the CLI's login had expired on 2026-11-18).

# Usage (audit 2026-11-28)

1 skill call (2026-11-28, one repo, with shared and personal contacts files); no `ai1 contacts` from the CLI. The only one of watches, routines and messages with real use; kept under watch. Measured by counting, in `~/.claude/projects/*/*.jsonl`, Skill calls with `"skill":"ai1:<name>"` and Bash calls of the CLI outside the ai1 repo (the skill name alone matches every session: it is in the skills list), plus the data files in the person's repos.
