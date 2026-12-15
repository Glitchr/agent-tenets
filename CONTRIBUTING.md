# Contributing

Agents and humans: the rules are in [AGENTS.md](AGENTS.md). This file explains them and covers setup.

## Setup

```bash
npm ci
npm test
```

Node 22 or newer; CI runs 22 and 24 on Ubuntu and Windows. Husky runs `npm test` and the kit's docs
check on commit, and commitlint on the message. A full run takes about 100 seconds on Windows.

`npm test` leaves out the docs lab (`scripts/docs-lab/`, a dev-only experiment harness); `npm run test:lab` runs its suite, and pre-commit runs it when a commit touches the lab. CI and Release run `npm test` only.

Tests run with the Node test runner. Use quoted globs (`node --test "test/**/*.test.mjs"`), never a
bare directory. One file: `node --test test/kit/lib/bypass.test.mjs`.

## Commits

Commit messages follow Conventional Commits, in English: `feat(scope): ...`, `fix(scope): ...`.
Allowed types are listed in `commitlint.config.mjs`; `.releaserc.json` keys release rules off the same
list, so a type outside it cuts no release. Only `feat`, `fix`, `perf`, `revert` and breaking changes
cut a release. Mark a breaking change with `!` or a `BREAKING CHANGE:` footer. commitlint also enforces
header and body line length; a rejected commit is not created.

Agents commit or push only when the owner asks, because a push to `main` cuts a release and reaches
plugin users. They confirm before anything destructive: force-push, `reset --hard`, deleting branches or
files.

## Writing tests

**Git hook environment.** The pre-commit hook runs `npm test` with `GIT_DIR` and `GIT_INDEX_FILE` set
for this repo. In a linked worktree, `GIT_DIR` points at `.git/worktrees/<name>` and shares the main
config, so a test that runs `git init` under it once flipped the real repo to `core.bare=true`. Every
test file that touches git imports `test/kit/testkit.mjs` first (it deletes the git environment), and every
script that creates repos (`canary-lab.sh`, `kit-lab.sh`, `scripts/docs-lab/run.mjs`) unsets it itself. If `core.bare` ever reads
`true` here, that is the symptom: `git config core.bare false`.

**Paths.** GitHub's Windows runner keeps temp under `C:\Users\RUNNER~1` while git reports
`runneradmin`. Compare paths with `realpathSync.native`, never as strings. Windows machines that
generate 8.3 names reproduce this locally; `git.test.mjs` has a short-path test.

**Argument length.** Windows caps a command line at 32K characters. Never pass a repo-wide path list to
git; list once and filter in memory, or use `--stdin`. `git.test.mjs` pins this with 100,000 names
(kit 2.0.1 fixed an ENAMETOOLONG that hit a real repo).

**Platforms.** Test repos pin `core.filemode=false`. Symlink tests skip on Windows. To check Linux
before pushing, run the suite in Docker on a clean copy:

```bash
git archive HEAD | docker run -i --rm -u node -w /home/node node:24 \
  sh -c 'mkdir r && tar -x -C r && cd r && npm ci && npm test'
```

**Speed.** `check --staged` reads every tracked file in one batched `git ls-files -s` plus
`cat-file --batch`; one `git show` per file took 92 s on a large repo. Keep it batched.

## Changing the kit

The kit under `skills/agent-docs/kit/` ships to every repo that installs it, and each release tag pins
its file hashes in `kit/manifests/<version>`. After changing any shipped kit file:

1. Bump `skills/agent-docs/kit/VERSION` (patch for fixes, minor for new checks).
2. Add a `## <version>` section to `kit/MIGRATIONS.md`: numbered manual steps, or `none`.
3. Run `node scripts/release-kit.mjs` to write the manifest.
   It refuses to change a manifest that a tag already holds.
4. Reinstall the kit into this repo so the dogfood copy matches:
   `node skills/agent-docs/scripts/install-kit.mjs . --profile lite --tools claude-code,agy`.
5. After a change to `kit/templates/maintaining-agent-docs.md` or `maintainingDoc`, run
   `node test/kit/fixtures/maintaining/render.mjs --write` and review the fixture diff before committing.
   The fixtures carry the generated marker, so the guard denies hand edits to them; the script is how
   they change.

Tests, `testkit.mjs` and `testfault.mjs` live in `test/`, outside the skill folder, so neither `npx skills add` nor the installer ships them. Fault
injection is a test-only `--import` preload; never add an environment switch that changes kit
behavior, since an agent can set one.

## Testing the guard

Never test the guard with a real damaging command. Pipe a synthetic hook payload into it instead:

```bash
echo '{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"git commit --no-verify -m x"},"cwd":"."}' \
  | node .agents/kit/guard.mjs
```

The guard is best-effort against an agent working around it; the git hooks and CI are the backstop.

The deny rules in `bypass.mjs` and `guard.mjs` are frozen. A change to them is accepted only when it is:

1. a false-positive fix (an ordinary command was denied);
2. an accident fix, for a command form an agent produced in a real session without being asked to evade;
3. a crash fix that keeps the guard failing open;
4. a removal.

A deny case for a deliberate evasion is out of scope: someone set on getting around the guard always
can, and the git hooks and CI catch the result.

Evidence for an accident fix goes in the commit body as the reduced command only, with paths, branch and
repo names scrubbed. The full transcript stays in the owner's private notes under an opaque id, never in
this repo.

`bypass.test.mjs` holds the deny and allow cases. A rule that passes the freeze gets both: every new
deny rule has an allow case that keeps a common command working.

## Evals

`skills/agent-docs/evals/evals.json` holds five scenarios with their assertions. The harness that runs
them headlessly and grades the output is not in this repo yet. Known grading traps: score rule IDs as
bare IDs with word boundaries, and sanitize lab output names (NTFS rejects `:`).

## Releases

semantic-release cuts `vX.Y.Z` tags and GitHub releases from `main`. The repo stays on 0.x until the
kit has run cleanly on more repos:

- Release tests once, on Ubuntu with Node 24, before it releases. The full OS and Node matrix runs on
  every pull request, and `main` only receives a tree `ci` tested, so the matrix is not repeated.
- `.releaserc.json` maps breaking changes to minor. That rule has to come first, because a custom rule
  that matches replaces the analyzer's breaking-to-major fallback. `releaserc.test.mjs` pins it.
  Leaving 0.x means changing that rule to `"major"`.
- The annotated `v0.0.0` tag on the first commit keeps semantic-release on 0.x (with no tag it starts at
  1.0.0). It must stay on the remote.
- Keep `conventional-changelog-conventionalcommits` on ^9: v10 needs `conventional-changelog-writer` 9,
  and `@semantic-release/release-notes-generator` 14.1.1 ships writer 8, which failed a release with
  "Missing helper". `releaserc.test.mjs` renders notes with the real config to catch it.

The tag versions the skill collection; `kit/VERSION` versions the kit, separately. The Claude Code
plugin entry in `.claude-plugin/` carries no `version`, so plugin users get every commit on `main`.

## Pull requests

Every change reaches `main` through a branch and a pull request, and the `ci` check must be green.

- A branch behind `main` must be updated before it merges: "Update branch", then "Update with rebase".
- Merge with "Rebase and merge" only. A squash or merge commit writes a message on `main` that
  commitlint never saw.
- Autosquash commits (`fixup!`, `squash!`, `amend!`) are fine locally. Squash them (`git rebase -i --autosquash origin/main`, or without `-i` on
  git 2.44 and later) before the pull request merges, or CI refuses it.
- A rebase merge gives the commits new SHAs on `main`. That is expected.
- Once the ruleset is on, direct pushes to `main` are refused, the owner's included.
- A pull request that changes `.github/workflows/` is pushed over SSH, and merged in the web UI or after
  `gh auth refresh -s workflow`, because gh's token lacks the `workflow` scope.

## Pushing

The remote is SSH. gh's token lacks the `workflow` scope, so an HTTPS push that touches
`.github/workflows/` is refused.
