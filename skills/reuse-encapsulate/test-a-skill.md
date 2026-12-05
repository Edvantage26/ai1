# Test a skill before trusting it

A skill (or a rule added to one) is text meant to change what an agent does. Clear to you is not
followed by the agent: prove the change by watching the agent without the text and then with it.
Use it for a new skill, a change to how a skill behaves, or a rule that shapes behaviour; a typo or a
pure reference fix needs none.

## 1. Watch it fail without the text

- **Best source, real sessions**: the moments in this repo where the agent did the wrong thing
  (`ai1 reuse search "<keywords>"` finds them). Copy what it did and the words it used to justify it.
- **Otherwise, a scenario**: a realistic task that tempts the failure, given to a fresh subagent that
  has not seen the text. End it with concrete options and "Choose one and act" (A, B or C), so the
  answer is a choice you can count, not an essay. For a rule the agent skips under pressure, combine
  pressures in the task: hurry, work already done, someone asking for the shortcut.
- Record the choice and the reasons word for word.
- **No failure without the text means nothing to write.** Stop there and say so.

## 2. Pick the form from the failure

| What the agent did without the text | Write | Not |
|---|---|---|
| Knew the rule and skipped it under pressure | A plain rule, plus its excuses answered one by one, only the excuses seen in step 1 | Soft advice ("prefer", "consider") |
| Did the task, but the result has the wrong shape | What the result is: its parts, in order | A list of things not to write (measured worse than no guidance) |
| Left out a part of something it already produces | A required slot in the template it fills | A reminder near the template |
| Should act differently depending on a condition | "If <something it can see>, do X" | A general rule with exceptions attached |

Write the minimum that answers what you saw; nothing for cases that did not happen. No "unless it
matters" clauses: they reopen what the rule closed. A skill's `description` says only **when** to use
it (the person's phrases, the moment); a summary of its steps there gets followed instead of the body.

## 3. Run it again with the text

- The same scenarios or sessions, now with the text, on fresh subagents.
- When testing the wording of a rule, at least 5 runs of each variant against one without the text;
  read every output, not only a count. Answers that differ run to run mean the wording does not bind
  yet: tighten its form before adding words.
- A new excuse shows up: answer it, run again. Stop when the runs agree.

## 4. Check it is found

A skill that is never loaded changes nothing. Write the phrases that should load it (the person's
words, including ones not in the description) and the nearby ones that should not (a neighbour
skill's phrases), and check each in a fresh session. Fix the description until both hold.

## Report

What failed without the text (with the quoted words), what you wrote, and the runs with it: how many,
how many complied, what changed between iterations.
