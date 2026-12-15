# Kit migrations

One `## <version>` section per release. Each section is a numbered list of manual steps the skill
performs and reports after installing that version, or `none`.

## 2.5.0

1. Full profile only (the lite profile has no staleness check): tell the owner a `Docs-Reviewed:` trailer now needs a reason after the spoke path (`Docs-Reviewed: <spoke path> <reason>`; whitespace, `:` or `,` separates them). A bare trailer no longer clears a spoke, and `stale` says so. In a repo with `"staleness": "strict"`, a push (and, with `"ci": "github"`, a pull request) whose only clearance is a bare trailer now fails. One trailer per spoke; a reason of only punctuation, or a list of spoke paths, clears nothing. The fix without rewriting history: `git commit --allow-empty -m "docs: review <spoke path>" --trailer "Docs-Reviewed: <spoke path> <reason>"`.
2. Full profile only: ask whether anyone besides the owner commits in this repo. If so, tell the owner to set `"staleness": "strict"` in `.agents/kit/config.json` (a new full-profile install takes `--staleness strict`; strict needs the full profile).

## 2.4.2

1. Tell the owner `commit-msg --range` needs git 2.31 or later (as 2.4.1 already did) and now refuses an older git with a message naming that version.
2. Tell the owner to add `.claude/`, `.githooks/` and `.husky/` to the paths the CI gate's owner review covers (step 2 in `docs/agents/maintaining-agent-docs.md`).

An invalid config shared by several parents in one range now warns once per distinct config text per run.

## 2.4.1

1. Tell the owner `commit-msg --range` and `stale --base` now fail on a shallow clone instead of judging a partial history; if `.github/workflows/agent-docs.yml` was hand-edited, restore `fetch-depth: 0`.
2. Tell the owner the range check now examines only commits that change an `AGENTS.md` (any one) or `.agents/kit/config.json`, so large pull requests check faster; an invalid config already in the base, or a bad directory name already in the base, is reported by the workflow's `check --staged` step instead.

An unknown config key now warns once per distinct config text per run.

## 2.4.0

1. When `config.json` sets `"ci": "github"`, report that the install's `sync` rewrote `.github/workflows/agent-docs.yml` (the whole file is replaced; hand edits are lost): full history, two new steps, and a 10-minute timeout for the per-commit checks.
2. Tell the owner the required `agent-docs` check now also fails a pull request that has a commit removing a rule line without a `Rules-Changed:` trailer (full profile, trailer rule on), including a commit amended or fixed up after the hook ran and a commit made without the hooks (a web edit, an "Update branch" merge), and reports stale spokes (failing only when `staleness` is `strict`). Merge-queue runs do neither range check, because a queue's squash commit can drop the pull request's trailers. A commit that deletes the kit or switches to `lite` or the trailer rule off is judged against its parent, so it cannot hide a removal made in that same commit.
3. Report that `sync` rewrote each git hook's `# agent-docs` line to check for `node` first. With `"ci": "github"`, a hook that cannot find `node` prints a warning and lets the commit through, because the CI workflow re-runs the checks: make the `agent-docs` check required for that to hold. With `"ci": "none"`, the hook still refuses the commit, now with a message saying to install Node 22+ or run git from a shell where `node` is on PATH.

## 2.3.1

none

## 2.3.0

none

## 2.2.0

none

## 2.1.0

none

## 2.0.3

none

## 2.0.2

none

## 2.0.1

none

## 2.0.0

none
