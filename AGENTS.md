# AGENTS.md: agent-tenets

Agent skills for coding agents, published as `Glitchr/agent-tenets`. Today it holds one skill,
[agent-docs](skills/agent-docs/SKILL.md), plus the kit that skill installs into other repos
(`skills/agent-docs/kit/`). Users read the [README](README.md); setup and the reasons behind these
rules are in [CONTRIBUTING.md](CONTRIBUTING.md).

**Agent tooling:** Supported: Claude Code and the agy CLI. Cursor and Copilot aren't wired. Chat apps
apply these rules only through a repo-aware agent. The kit and every hook need Node 22+ on PATH.

## Commands

- `npm ci`, then `npm test` (Node test runner, about 100 s on Windows; quote the globs).
- One file: `node --test test/kit/lib/bypass.test.mjs`.
- After a shipped kit change: `node scripts/release-kit.mjs`.
- This repo's own docs check: `node .agents/kit/agent-docs.mjs check --skill skills/agent-docs/kit`.

## Rules

- Write the failing test first, and run the whole suite before calling a change done ([setup](CONTRIBUTING.md#setup)).
- Change a shipped kit file only with a `kit/VERSION` bump, a `MIGRATIONS.md` section and a regenerated manifest ([changing the kit](CONTRIBUTING.md#changing-the-kit)).
- Never add an environment switch that changes kit behavior; inject test faults with the `testfault.mjs` preload ([changing the kit](CONTRIBUTING.md#changing-the-kit)).
- Import `test/kit/testkit.mjs` first in every test that runs git, and unset the git env in any script that creates repos ([writing tests](CONTRIBUTING.md#writing-tests)).
- Compare paths with `realpathSync.native`, and never pass a repo-wide path list on a git command line ([writing tests](CONTRIBUTING.md#writing-tests)).
- Never test the guard with a real damaging command; pipe a synthetic payload into it ([testing the guard](CONTRIBUTING.md#testing-the-guard)).
- Add a guard deny rule only for an accident seen in a real session, with an allow case for the common command it could catch; never for a deliberate evasion ([testing the guard](CONTRIBUTING.md#testing-the-guard)).
- Keep the `v0.0.0` tag on the remote and the breaking-to-minor rule first in `.releaserc.json` while on 0.x ([releases](CONTRIBUTING.md#releases)).
- Write Conventional Commits in English; only `feat`, `fix`, `perf`, `revert` and breaking changes cut a release ([commits](CONTRIBUTING.md#commits)).
- Commit or push only when the owner asks, and confirm before any destructive git or file operation ([commits](CONTRIBUTING.md#commits)).
- After a change, update the docs it affects in the same branch; see [how to maintain these docs](docs/agents/maintaining-agent-docs.md#keep-docs-current).

## Specs and plans get a review loop

Before asking the owner to approve a design spec or an implementation plan, run an adversarial review
loop until the reviewer returns CLEARED (zero BLOCKER, zero SHOULD-FIX). Claude Code uses the
`plan-reviewer` subagent (`design` mode for specs, `plan` mode for plans) and resumes the same agent each
round; agy spawns a separate reviewer agent or does a cold read-only pass. The repo-specific checks the
reviewer adds are in [docs/agents/plan-review.md](docs/agents/plan-review.md).

<!-- agent-docs:begin -->
- Repo-wide must-follow rules go in this file as one sentence plus a link; how something works goes in this file or the existing docs it links; a rule for one directory goes in that directory's `AGENTS.md`.
- Never create `CLAUDE.md` or `CLAUDE.local.md`: either one stops Claude loading this file. Claude-only notes go in `.claude/rules/claude.md`. Launch Claude at the repo root: from a subdirectory it runs none of the repo's hooks.
- Review any change to `.agents/` or `.claude/` as code. Agents never bypass the git hooks (`--no-verify`, `HUSKY=0`); a bypass is run by the owner in their own terminal.
- Docs checks run at commit; how to maintain these docs: `docs/agents/maintaining-agent-docs.md`.
<!-- agent-docs:end -->
