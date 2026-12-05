---
name: release
description: Publish a new version of ai1 - pick the version, bump it with npm run release, check that nothing private is in the public repo, test, commit, tag, push, watch CI and update the installed plugin. Only for the ai1 repo. Use when the person says "publica versión", "publica una versión", "saca release", "haz release", "sube versión", "release", "publish a version", "cut a release", "tag a new version".
---

# Release ai1

A release is a commit `release: vX.Y.Z - <summary>` on `main` plus a lightweight tag `vX.Y.Z` (no
GitHub release). The person asking for it ("publica versión") is the approval to push and tag;
otherwise ask before step 4.

## 1. Pick the version and the summary

- `git log --oneline $(git describe --tags --abbrev=0)..main`: what is new since the last tag. Nothing
  new: say so and stop.
- Version: minor (`0.N+1.0`) when it adds, changes or removes behaviour, commands or skills; patch
  (`0.N.M+1`) for fixes only.
- Summary: one line of what the person can now do or no longer has, in the style of earlier releases
  (`git log --oneline --grep '^release:' -5`).

## 2. Bump and check, in a worktree

- `ai1 worktree create release-<x-y-z>` (dots as dashes) and work inside it (/worktree).
- `npm run release -- X.Y.Z`: writes the version in `plugin.json`, `marketplace.json`, `package.json`
  and the status line of `.ai1/okf/overview.md`.
- `npm run release -- --scan`: read every hit. Only generic examples may stay (a product named as an
  example, the author); anything of a real machine, client, host or person is removed in its own commit
  first. The person's private words go in `.ai1/local/release-private-patterns.txt` (ignored by git).
- `npm test` (full), `claude plugin validate .`, `node bin/ai1 okf validate .ai1/okf --strict`: all green.
- Commit `release: vX.Y.Z - <summary>`, then `ai1 worktree finish release-<x-y-z>` (no push).

## 3. If main moved meanwhile

`worktree finish` stops on a conflict: merge `main` in the worktree, keep the newer `generated` time
and the new version in `overview.md`, run the tests again, commit, finish again. If another release
took the same version, bump to the next one.

## 4. Tag and push

From the main checkout: `git tag vX.Y.Z`, `git push origin main`, `git push origin vX.Y.Z`.

## 5. Check CI and update the installed plugin

- `gh run list --limit 1`, then `gh run watch <id> --exit-status`: every job (Node 18, 20, 22 and
  `test-windows`) green. A red job is fixed now, in its own worktree, and released as a patch.
- `claude plugin marketplace update ai1` and `claude plugin update ai1@ai1 --scope user`; check with
  `claude plugin list` (run from this repo, without `--scope` only the project install moves).
- Tell the person: version, summary, CI result, and that running sessions keep the old hooks until
  restarted.
