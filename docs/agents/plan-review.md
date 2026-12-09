# Plan review: project-specific checks

Mandatory, on top of the reviewer's default design and plan checks. Cite file paths.

## Installed repos are the consumers

- The kit runs inside other people's repos on every commit and every agent Write, Edit or shell call. A
  plan that changes `skills/agent-docs/kit/` must say what an already-installed repo sees on upgrade:
  the `kit/VERSION` bump, the `MIGRATIONS.md` steps, and whether `sync` rewrites files the owner edited.
- A new check or guard rule that can fire on existing repos needs a migration note or a warn level
  first; an upgrade that blocks every commit in a repo is an outage there.
- Kit files are pinned by `kit/manifests/<version>`; a tagged manifest never changes.

## The guard and hooks fail open

- The hooks and `guard.mjs` are best-effort and fail open on internal errors (`kit/lib/entry.mjs`); the
  CLI as CI runs it (no `--hook`) fails closed, exit 1, on purpose. A plan must not make a hook fail
  closed or the CI path fail open, and must not add an environment variable, flag or file an agent could
  set to switch a check off.
- Every new deny rule in `kit/lib/bypass.mjs` needs an allow case for the common command it could catch
  (`git commit -m "$(cat <<'EOF' ...)"`, `git push origin "$(git branch --show-current)"`).
- A plan that adds a deny case to `bypass.mjs` or `guard.mjs` without accident evidence ("Testing the
  guard" in `CONTRIBUTING.md`) is a BLOCKER.

## Platforms and git

- Tests and scripts run on Windows and Linux (CI matrix in `.github/workflows/`). Check path comparison
  (`realpathSync.native`), the 32K Windows command-line limit, symlinks and file modes.
- Anything a git hook spawns inherits `GIT_DIR` and `GIT_INDEX_FILE`; a test or script that creates repos
  must clear them (`test/kit/testkit.mjs`).

## Releases

- `.releaserc.json` order and the `v0.0.0` tag keep the repo on 0.x; a plan that touches release config
  must keep `releaserc.test.mjs` green and say which commit types it adds.
- The Claude Code plugin (`.claude-plugin/`) has no `version`, so every commit on `main` reaches plugin
  users: a plan must not leave `main` in a half-done state.
