# The agent that never sees the code

Shared by /ai1:design-review-usability (the user-agent that tries a flow) and
/ai1:test-plan-scenarios (the QA agent that writes the scenarios). The agent that built a change knows
where everything is and what the code does, so it confirms its own work, bugs included. A fresh agent
that knows only who the user is and what they want finds what that user would run into.

## What it gets

- **A profile, word for word**, from the `## Users` section of the knowledge concept of type `Product`
  (one `### <name>` per profile: who they are, what they already know, device, what they come to do).
  Both skills read the same profiles, so the QA and the simulated user talk about the same people. No
  profile that fits: ask the person and record it there first (/ai1:okf-maintain-knowledge).
- **A goal or the request, in the user's words**: what the person asked for, or what this user comes to
  do ("invite a new client and see them in my list"), never in the code's words.
- **What its skill adds to the brief**, and nothing else: the usability review gives the start URL and
  the viewport; the QA gets the flow's story from the registry of flows, the list of files the change
  touches (names only, to know which parts moved) and the odd cases to think about.
- Launched as a **new subagent** (your Agent tool, general-purpose), with only the filled-in brief: none
  of this conversation.

## What it never gets

- The code, the diff, repository paths beyond that list of file names, or permission to read them.
- Screenshots with captions, step names, storyboard notes or any hint of where things are or how they
  work.
- What the builder thinks is wrong or right: no "check that X works", only the goal.

## What comes back

- Labelled **synthetic** everywhere it is shown (report, storyboard, scenario list): an agent playing a
  user, not a real person. What matters most (a P0 or P1 finding, a critical flow) is worth confirming
  with one real person of that profile.
- Read it yourself: drop what this profile would not do or notice, and keep the rest tied to the step or
  scenario it came from.
