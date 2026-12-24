---
name: okf-interview-project
description: >-
  OKF — Interview the person about the project (purpose, users, scope and what is out, constraints,
  technical vision, how it runs and ships, who decides), inferring first from the repo and asking only
  what is left, and keep the answers and open questions in the knowledge bundle. Use when the person
  says "inicializa el proyecto", "entrevístame sobre el proyecto", "define los requisitos", "qué te
  falta saber del proyecto", "interview me about this project", "define the requirements", "qué stack
  uso para este proyecto", "elige el stack ideal", "which stack should we use", or accepts
  the offer of /ai1:core-setup-repo or the session-start line naming project gaps. Also for a project
  already built or documented: "repasa la documentación y saca las dudas", "revisa el proyecto y apunta
  las dudas", "qué dudas quedan en el proyecto", "review the docs and list the open questions" (review
  mode: reads everything and records the doubts, by who to ask, without asking).
allowed-tools: Bash("${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context *) Bash("${CLAUDE_PLUGIN_DATA}/bin/ai1" okf project *) Bash("${CLAUDE_PLUGIN_DATA}/bin/ai1" okf stack *)
---

# Interview the person about the project

Goal: the agent understands the project before working on it, and what only the person knows is
asked once and kept in the knowledge bundle, not lost in a chat. It works the same on a new project
and on one already built or documented: there the code and the existing documents answer most of it,
and the interview asks only what they do not say or where they disagree. Three modes:
- **kickoff**: first time, or most categories missing;
- **resume**: a few gaps or open questions left;
- **review**: the person asks to go over the documentation and collect the doubts ("repasa la
  documentación y saca las dudas"). Nothing is asked in the moment: every doubt is recorded with who to
  ask, ready to send to each one. Steps 1 and 2, then [Review mode](#review-mode) instead of 3 and 4.
If `ai1 okf project gaps` says the project context is off in this repo, do not offer this skill; run it
only when the person asks.

Where it lives (all in the bundle, `.ai1/okf/`):

| What | Where | Written by |
|---|---|---|
| Purpose, users, scope (what is in and what is out, with why), constraints, stack, technical vision, run and test, deploy, integrations and data, decision makers | `product.md` (`type: Product`), one `## <heading>` each | you, editing the concept |
| How it runs in production: deploy, environments, logs, database, access, monitoring, alerts | `operations.md` (`type: Operations`), one `## <heading>` each | you, editing the concept |
| Questions the person cannot answer now, and assumptions; requests (what someone has to do or send) | `questions-and-requests.md` (`questions.md` or `requirements/questions.md` in older bundles) | `ai1 okf project question add\|assume\|answer` and `ai1 okf project request add\|done\|cancel` only |
| The pieces the project uses (hosting, data, logs, monitoring, auth...): integrated, pending or none | `stack.md` (`type: Stack`) | `ai1 okf stack adopt\|add\|set` only |
| A technical choice worth its own why (architecture, payments, auth...) | `decisions/<slug>.md` (`type: Decision`, tag `technical-vision`) | you, with /ai1:okf-maintain-knowledge |

`ai1` below is `"${CLAUDE_PLUGIN_DATA}/bin/ai1"`.

**Who answers decides where it goes.** The interview has two blocks:
- *Product* (the client or whoever owns the product): purpose, users, scope, constraints, who decides.
  What they impose stays even if the developer would choose otherwise ("it must talk to their SAP",
  "their servers, in the EU"): a line in `## Scope` or `## Constraints`, with who said it.
- *Technical vision* (the developer): how they picture it built, which existing libraries or services
  to reuse, how it integrates with what exists, what to avoid, and the non-functional targets
  (performance, security, cost). The developer changes them without asking anyone.

What "done" means for a piece of work is not kept here: a deep plan's `# Behaviour` scenarios, each
with its tagged test, hold it.

## 1. See what is missing

Run `ai1 okf project gaps`. With no Product concept yet, run `ai1 okf project init` first (it creates
`product.md`, `operations.md` and the questions file, and links them from the bundle index; run it
again in an older repo and it adds only what is missing). Each category reads clear, partial or missing.

## 2. Infer before asking

Read the repo and the bundle for every partial or missing category: README, manifests (stack),
`.ai1/config.json` verify commands (run and test), CI and deploy files, env examples (integrations),
existing concepts. In resume mode, also what this session already learned.

For operations, look also at what production really has, when you can reach it read-only: the
deploy platform, the log and monitoring tools, the alert channels (the customization below may name
the person's own tools and how to query them). Each section of `operations.md` gets the exact command
or place (how to read the logs, open a tunnel to the database, get into the server), and secrets only
as where they live (a secret manager item, the platform's environment), never their value. Existing
runbooks or operations concepts are linked from it, not copied. A topic the project lacks (no
monitoring, no alerts, no backup of its data) is an open question `--about operations`, with your
recommendation to set it up.

Then the project's documents **outside the repo**: many projects keep the brief, the quote or
contract, the client's spreadsheets and specs, and meeting notes in a project folder elsewhere.
- Where to look: the folders the customization below names (a project's own, or the person's
  default with the project name in it, e.g. a docs folder per project on a synced drive); links in
  the README, CLAUDE.md or the bundle to documents outside the repo; the knowledge of `related`
  repositories in `.ai1/config.json`.
- List what is there and read the relevant ones (briefs, quotes, contracts, client spreadsheets,
  specs, notes); skip what is clearly unrelated.
- Cite the document as the source of each fact you take from it, next to the fact in the concept.
- Before the first question, tell the person which documents you read and ask once whether there
  are more to read first (other folders, links, attachments). When they point to a folder no
  customization names, offer once to save it with /ai1:core-customize-skill (for this project, or
  as their default for every project), so the next interview reads it on its own.

Write what you found into the Product sections as a **draft**, then show the person a short summary
of it ("this is what I understood; correct anything wrong") before the first question. Never ask what
the repo or those documents answer.

## Review mode

For a project that already has documentation (concepts in the bundle, the client's documents, the code
itself). After steps 1 and 2 (the draft is written, nothing asked yet):

1. Read every concept of the bundle, from `index.md` down, and the outside documents found in step 2.
   Compare them with the code where they describe it.
2. Look for doubts, one per real doubt (merge the ones that are the same):
   - a gap: a category `gaps` marks missing or partial, a section with `TBD`/`TODO`, a behaviour the
     code has and no concept explains, or the other way round;
   - a contradiction: two concepts, a concept and a client document, or a document and the code say
     different things;
   - an unsourced claim: a fact or a decision with no source and no known why (who decided it, from
     which document);
   - something taken for granted that changes what gets built (limits, volumes, who may do what, what
     happens on failure);
   - no stack decision (`decisions/stack-choice.md`) in a project with code: a question for the
     person to review the stack, with your read of whether it still fits (step 0 of
     [stack-selection.md](stack-selection.md)).
   Leave out what the code or the documents answer, and what would not change anything.
   Also what someone has to do or send for the work to go on (an access not given yet, material that
   has not arrived, an account to create): those are requests, not questions.
3. Run `ai1 okf project question list` (questions and requests) and skip what is already there.
4. Record each one: `ai1 okf project question add --about <concept.md or category> --ask "<who>"
   "<question>"`. The question stands alone (the person sends it to someone who does not read the
   repo) and, when you have one, ends with your recommended answer. Who to ask: the contact who owns
   that part (`ai1 contacts`: the client for product and scope, a provider for its service, the
   decision makers of `product.md`), "the team" for what another developer knows, nobody (`--ask`
   left out) for what the person decides. A name that is not a contact gets a note from the command:
   use the contact's exact name, or tell the person who is missing from the contacts. A request:
   `ai1 okf project request add --ask "<who>" --about <concept.md or category> [--blocks "<what it
   holds up>"] "<request>"`.
5. A doubt you can resolve by reading more (git history, the live system read-only): resolve it and
   write it where it belongs instead of recording it.
6. Close with the count of questions and requests per person (`ai1 okf project question list --ask
   "<who>"` for each), the blocking requests and the most important questions of each, and offer to gather each person's in one message
   (/ai1:messages-draft-message). Validate the bundle (/ai1:okf-validate-bundle .ai1/okf).

## 3. Ask, one question at a time

- Kickoff starts open: "¿Qué es este proyecto y para quién?" Then follow the answer: make vague words
  concrete, surface assumptions, find the edges, ask why.
- Rank the rest by impact × uncertainty: what would change most what gets built, and what you are
  least sure of. At most 5 questions per sitting; the rest stay as open questions for another time.
- Every question carries your recommended answer and why, so the person can just say yes.
- Scope: offer the candidate features as a multi-select (`AskUserQuestion`); what is chosen goes in
  `## Scope` as in, the rest as out with its reason.
- Technical vision: propose, do not only ask. For each piece the project needs (auth, payments,
  storage, queues, UI kit...), look first at what the repo and the person's other projects already
  use and at the person's defaults (their customization), then search the web for the current
  options, and offer two or three with your recommendation and why ("para pagos: Stripe Checkout o
  Redsys; recomiendo Stripe porque..."). Ask about the developer's own picture only where it differs
  from their defaults.
- The stack itself (language, framework, data, hosting, architecture): when the project has no code
  yet, the person asks which stack to use, or a project already built has no stack decision, follow
  [stack-selection.md](stack-selection.md) before the pieces: drivers (what it does, load now and
  expected growth, data, team, budget), whole stacks weighed against them (the current one among them
  when there is code), one recommended, kept as a decision with when to revisit it.
- Stack pieces: run `ai1 okf stack catalog` (the person's stack and the plugins' they enabled).
  - With pieces: in the technical-vision block, offer the ones this project's `stack.md` does not have
    yet (`ai1 okf stack list`), as a multi-select (`AskUserQuestion`), one question per `area`, at most 4
    each, pre-selecting those whose `applies` fits what you know of the project and saying why. A piece
    that clearly does not apply is not shown: record it as `none` with the reason. Chosen pieces:
    `ai1 okf stack adopt <id>...` (pending); the rest: `ai1 okf stack add --scope project --id <id>
    --title "..." --state none --note "<why>"`.
  - Without pieces: ask the technical vision as above; create no `stack.md`.
  - The person's own stack: when they name the same pieces project after project ("siempre uso X"),
    offer once to add them to it, each written in full and shown first: `ai1 okf stack add --scope user
    --id <slug> --title "..." --area "..." --applies "..." --setup "..." --check "..."` (the `setup` can
    name a skill that holds how it goes into code; the `check`, how it is verified).
  - A piece becomes `integrated` only after its `check` passed (`ai1 okf stack set <id> integrated
    --note "<how, date>"`); a piece set up but not checked stays pending.
- Stop when the person says enough ("vale", "ya está", "stop"), when the cap is reached, or when a
  wrong guess would no longer matter.

## 4. Write every answer where it belongs, at once

- Product facts, scope and technical vision: edit the section of `product.md`, replacing what the
  answer contradicts instead of adding beside it; refresh its `generated`. A line the client imposed
  says so ("(client)"). Write in the person's language.
- A technical choice with alternatives worth keeping (why this one, what was ruled out, what to
  avoid): a decision concept tagged `technical-vision` (/ai1:okf-maintain-knowledge), linked from
  `## Technical vision`.
- Not known now ("lo hablo con el cliente"): `ai1 okf project question add --about <category>
  --ask "<who>" "<question>"`, `--ask` naming who will answer it (a contact of the project, "the
  team"; left out when it is the person), so the questions for each one can be sent together
  (/ai1:messages-draft-message); when you must go on anyway, `ai1 okf project question assume <id>
  "<assumption>"` and say you are working on it.
- Something someone has to do or send ("me tiene que dar acceso", "nos manda el logo"): `ai1 okf
  project request add --ask "<who>" [--blocks "<what>"] "<request>"`.
- An answer to an open question: `ai1 okf project question answer <id> "<answer>" --to <concept>`,
  after writing it into that concept.

## 5. Close

Run `ai1 okf project gaps` again and tell the person in a few lines what was recorded and what is still
missing or open. Validate the bundle (/ai1:okf-validate-bundle .ai1/okf).

## Fixed rules

- Infer first, show the draft, then ask: never a form, never a question the repo or the project's
  documents already answer.
- At most 5 questions per sitting, one at a time, each with a recommended answer. Review mode asks
  none: it only records them.
- Questions for a client are recorded only in a repo that is not public.
- Nothing the person did not say is written as theirs.
- The questions file is changed only through `ai1 okf project`, never by hand.
- Never run in the middle of another task: offered at its routes, done when the person says yes.

## Customization

This project or the person may add their own rules below; they never override the fixed rules. If no `## ai1 customization` section follows, run `"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context okf-interview-project` and apply what it prints.

!`"${CLAUDE_PLUGIN_DATA}/bin/ai1" skill-context okf-interview-project`
