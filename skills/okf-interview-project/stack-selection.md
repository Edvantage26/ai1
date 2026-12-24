# Stack selection

How the technical-vision block chooses the stack the application is built on (language, framework,
data, hosting, architecture) when the project has no code yet, when a project already built has no
stack decision, or when the person asks which stack to use ("qué stack uso para esto", "elige el stack
ideal", "revisa el stack"). The goal: two or three whole stacks weighed
against what this project needs now and at the scale it expects, one recommended, the choice kept in
the bundle with when to revisit it.

## 0. A project already built

A project often grows on the stack its prototype started with, and no one looks at it again: each
change matches the code around it. When there is code and no stack decision (or the person asks):

- Read the stack it has from the code (manifests, folders, build or no build) and how it grew: the
  largest files, the same workaround repeated, what is built by hand that a framework or library would
  give, how much of the git history touches each part.
- Write down, with that evidence, where it already strains and where it does not.
- In step 4 the current stack is always one of the candidates; every other candidate says what moving
  costs and whether it can be done piece by piece (new screens or modules in the new stack while the
  old ones keep working), instead of as one rewrite.

## 1. Drivers

The facts that decide the stack. Take them from the draft and the answers already given; ask only the
ones that are missing and would change the choice, inside the interview's question cap (at most 3 of
them), each with your recommended answer.

| Driver | What to pin down |
|---|---|
| Kind of application | web, mobile (native or not), API for others, desktop, CLI; real time, offline, heavy AI or data processing |
| Load at launch | users, requests or data volume in the first months, as an order of magnitude |
| Expected growth | the same in one to two years, and what grows first (users, data, integrations, regions) |
| Data | how much, how related, how sensitive; regulation or residency that applies |
| Who builds and keeps it | the team's languages and frameworks, how many people, who runs it once delivered |
| Budget and time | time to the first release, monthly running cost the project can carry |
| Imposed | what the client or the context fixes (their cloud, their identity provider, an existing system) |

Order of magnitude is enough ("hundreds", "tens of thousands"): the choice changes at those steps,
not at exact numbers. A driver nobody knows yet is an open question with an assumption
(`ai1 okf project question assume`), and the stack is chosen on the assumption.

## 2. Start from what is known

- First the person's own: `ai1 okf stack catalog`, the stack of their other projects, the defaults in
  the customization of this skill. Known technology is the default: it is cheaper to build, run and
  hire for, and its failures are already understood.
- Leave it only where a driver asks for it (real time with many connections, offline sync, a regulated
  data store, a client's imposed platform), and say which driver.
- The simplest stack that meets the drivers is always one of the candidates (one deployable, one
  database), to compare the others against.

## 3. Research only the open parts

For each layer the known stack does not cover, or where a driver pushes it to its limits, search the
web for the current options: maturity and maintenance (last release, who backs it), how it behaves at
the expected scale (engineering write-ups, post-mortems, the maintainers' own limits), running cost at
that scale, and lock-in. A wide look (several layers) goes to one subagent with the queries written
without the project's name; bring back the options with a link and date each. Vendor pages overstate;
post-mortems understate. With no web search available, say so and mark the options as not checked.

## 4. Two or three whole stacks

Propose whole, coherent stacks, not pieces chosen one by one: a frontend, backend, data store,
hosting and the main libraries that work well together. For each:

- one line on its idea ("everything in one full-stack framework", "API + separate SPA", "serverless");
- a table against the drivers: fits, fits with effort, does not fit, each with its reason;
- where it breaks first as the project grows, and what the next step would be then;
- what it costs to run at launch and at the expected growth, as an order of magnitude.

Recommend one and say why in terms of the drivers. The person chooses (`AskUserQuestion`, the
recommended one first); what the client imposed is not up for choice.

## 5. Keep it

- The choice: a decision concept `decisions/stack-choice.md` (`type: Decision`, tag
  `technical-vision`, with /ai1:okf-maintain-knowledge) with the drivers, the stacks weighed and why
  each was ruled out, the chosen one with its sources, and a `# Revisit when` section: the measurable
  thresholds at which the choice should be looked at again ("more than ~N concurrent users: move the
  jobs to their own worker", "data over ~N GB: a read replica"), from step 4's "where it breaks first".
- `## Technical vision` of `product.md`: the chosen stack in a few lines, linking that decision.
- The person's pieces it uses (hosting, logs, monitoring...): adopted into `stack.md` as the interview
  does with the catalog; a new piece the project needs that is not in the catalog:
  `ai1 okf stack add --scope project`.
