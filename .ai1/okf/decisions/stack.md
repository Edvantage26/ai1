---
type: Decision
title: Stack - what the person always uses, chosen per project and kept in the bundle
description: Why a person's usual pieces (hosting, data, logs, monitoring, auth...) are a structured stack with three sources, offered in the project interview, instead of prose in a customization or one decision per piece.
tags: [decision, okf, project-context, stack]
status: stable
generated:
  by: claude-code/claude-opus-5-5
  at: '2026-12-24T14:52:00Z'
---

# Decision

Asked by the person on 2026-11-22 ("una skill de definir stack ... que pueda establecerse a nivel de
proyecto o a nivel global de usuario, y si ya existe a nivel de usuario que pregunte cual de ese stack
quiere meter en el proyecto"), approved the same day. A stack is a list of pieces with a fixed format
(area, applies, setup, check); the person's and their enabled plugins' make the catalog; each project
keeps the pieces it chose with their state. How it is built: [okf feature](../features/okf.md).

# Why

- Prose in a customization cannot be offered as a choice nor audited; a structured piece can be
  pre-selected by `applies` and checked by `check`.
- One technical-vision decision per piece would mix "what I always use" with choices weighed against
  alternatives; a piece links to a decision in its note only when there was such a choice.
- The project's `stack.md` answers "what does this project have integrated" in one place; how each
  piece is operated stays in `operations.md`.
- A plugin source lets a person's private pack carry their stack to any machine, like its
  customizations ([project operations](project-operations.md)).

# Seen in the first real audit (2026-11-22)

- A piece's `check` must be verifiable with the tools at hand (an owner Kuma's API does not return was not).
- `applies` must say the exceptions people really have (a dev database, a domain older than the
  convention, a worker app instead of scheduled jobs), or a piece stays pending for the wrong reason.
- The `check` should catch the rule, not only the effect: "logs arrive" passed for a hand-made client
  that the person's rule forbids; the check now also asks for the shared package.
- `ai1 okf project init` also creates the Product concept and starts the project context: an audit that
  only needs `operations.md` must not run it (left the repo with interview gaps at every session start).

# Removed: the define-stack skill (2026-11-22)

`/ai1:okf-define-stack` shipped in v0.61.0 and was removed the same day, asked by the person ("si deja de
ser importante quizás mejor borrar"): once each technology has its own skill holding how it is set up,
checked and operated, the person's stack is a handful of lines pointing to those skills, and a skill's
description costs context in every session. What stays is what the project gains: `ai1 okf stack`, the
project's `stack.md` with its states, the offer in the interview and the pending pieces at session start.

# Stack selection at kickoff (2026-12-24)

Asked by the person on 2026-12-24 ("al iniciar un proyecto ... que buscara el stack tecnológico ideal
para la aplicación ... en base a lo que se quiere hacer o escalar"), approved as proposed. The pieces
above cover the person's infrastructure, not the application's language, framework, data and
architecture; the interview proposed technical options piece by piece, with no method for the whole.

- **A step of the interview, not a skill**: the interview already gathers the drivers, offers the
  catalog and writes the bundle; a skill of its own would repeat that and cost a description in every
  session, the reason the define-stack skill was removed. The method lives in a file next to the
  interview (`stack-selection.md`), read only when it applies, so the SKILL.md stays short.
- **Whole stacks, not pieces**: pieces chosen one by one can each be right and not fit together.
- **Known technology by default**: left only where a named driver asks for it; the simplest stack is
  always a candidate.
- **Scale as `Revisit when`**: the expected growth is an order of magnitude, so the decision records
  the thresholds at which it should be looked at again instead of building for a scale not reached.
- The brainstorm skill's "qué arquitectura usamos" stays for open architecture questions; a new
  project's stack goes to this step, which ends in a decision kept in the bundle.

# Not done

- A piece adopted by a project is a copy: a later change in the catalog is not flagged.
- Whether a piece applies is judged by the agent reading `applies`; ai1 evaluates no conditions.
