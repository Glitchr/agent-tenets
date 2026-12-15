# agent-tenets

[![release](https://img.shields.io/github/v/release/Glitchr/agent-tenets)](https://github.com/Glitchr/agent-tenets/releases)
[![tests](https://github.com/Glitchr/agent-tenets/actions/workflows/release.yml/badge.svg)](https://github.com/Glitchr/agent-tenets/actions/workflows/release.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![skills.sh](https://img.shields.io/badge/skills.sh-agent--docs-black)](https://skills.sh/Glitchr/agent-tenets)

An Agent Skill that turns a repo's docs into a short `AGENTS.md` that Claude Code, Codex and
Antigravity load natively, plus one doc per subsystem written from the code, and installs a kit of checks, git hooks and agent guards
that checks their structure on every commit and reports spokes whose code changed without them.

Measured on Claude Code and Antigravity's agy CLI. Codex reads the same `AGENTS.md` natively, and the
kit enforces the size limit Codex's docs give, which was not measured here. Cursor and Copilot read
`AGENTS.md` too, per their docs, without the kit's guard: see [Cursor and Copilot](#cursor-and-copilot).

## Install

```bash
npx skills add Glitchr/agent-tenets -g -a claude-code -a antigravity-cli
```

Add `-a codex` for Codex. On Windows without symlink rights, add `--copy`. Always pass `-g`: a
project-level install puts the skill inside the repo you are documenting, and the kit's check K10
fails on that.

Claude Code can also install it as a plugin from this repo's marketplace, which tracks every commit on
`main`. The skill is then named `agent-tenets:agent-docs`.

```text
/plugin marketplace add Glitchr/agent-tenets
/plugin install agent-tenets@agent-tenets
```

Then ask your agent in plain words:

```text
Our docs are a mess. Restructure them so I stop re-explaining the project every session.
Split this 900-line CLAUDE.md.
Write an AGENTS.md for this repo.
```

Requires Node 22 or newer on `PATH` for every contributor, because the kit's hooks run on Node.

```bash
npx skills update -g   # update
npx skills check -g    # check for a newer version
```

## Why you need it

An instructions file grows by one rule per incident until nobody can tell which rules still hold,
and every session loads all of it whether the task touches auth or billing. Past a certain size, tools
stop reading it in full without telling you: agy cuts the file at 24,000 bytes (measured), and Codex's
docs say it stops adding `AGENTS.md` files once their combined size reaches 32 KiB by default
(configurable in Codex). Long lines hide the size, so a 110-line
file can already be 24 KB.

Different tools also read different files. Claude Code loads `AGENTS.md` natively, but a project
`CLAUDE.md` or `CLAUDE.local.md` switches that load off (measured with Claude Code 2.1.337). A team
that keeps both ends up with two rule sets that drift apart, and each tool follows its own.

Hand-written architecture docs describe the code as it was when someone last had time to write.
An agent can't tell a stale doc from a current one, so it follows both with the same confidence.

## Before and after

The first production rollout, on a private web app:

| | Before | After |
| --- | --- | --- |
| `AGENTS.md` | 110 lines, 23,735 bytes: 265 bytes short of agy's cut | 123 lines, 15,184 bytes |
| Claude Code | a 5-line `CLAUDE.md` pointing at `AGENTS.md`, which switched the native `AGENTS.md` load off | no `CLAUDE.md`; native load |
| Lessons in one developer's private agent memory | 32 that nobody else's agent could see | moved into the spokes and the repo's workflow rules |
| Doc checks | none | K1-K10 on every commit, a stale-spoke report on every push |

## What it builds

```text
AGENTS.md                               the hub: one-line laws with links, plus a Domains index
docs/architecture/*.md                  one spoke per subsystem, written from the code, citing file paths
docs/architecture/project-structure.md  where a new file goes
.agents/kit/                            the checker, git hooks and the in-loop guard
```

The hub keeps only the rules that apply to every change, one imperative sentence each, linked to the
spoke that explains them. Its Domains index tells the agent which spoke to open:

```markdown
| You're touching… | Read |
| --- | --- |
| Auth, roles, the access-token hook | [docs/architecture/auth.md](docs/architecture/auth.md) |
```

Each spoke lists the files it describes in `covers:` frontmatter. When those files change and the
spoke doesn't, the pre-push hook reports it.

The skill sizes the result to the repo. A small project gets a short `AGENTS.md` and no spokes; a
repo with several subsystems gets the hub, the spokes and a project-structure doc. When the existing
docs are already fine, it says so instead of restructuring them.

## How the kit keeps it that way

The skill writes the docs once. After that, the kit in `.agents/kit/` does the upkeep:

| When | What runs |
| --- | --- |
| `pre-commit` | `check --staged`: hub budget (K1), no `CLAUDE.md` (K2), kit-owned files untouched (K3), dead links and paths (K5), law-line length (K6), every spoke linked from the hub (K8), and four more |
| `commit-msg` | a commit that removes or rewrites a law line needs a `Rules-Changed:` trailer saying why (`"rulesChangedTrailer": "off"` in `config.json`, kit 2.2.0+, turns this off) |
| `pre-push` | lists spokes whose `covers:` files changed without them; a `Docs-Reviewed: <spoke> <reason>` trailer on a commit in the range clears a spoke |
| each Write, Edit or shell call | the guard denies creating `CLAUDE.md`, growing the hub past budget, editing kit-owned files, `--no-verify` or `HUSKY=0`, and a `config.json` edit that turns `ci` off, switches `profile` to `lite`, turns `rulesChangedTrailer` off, moves `staleness` or `referenceCheck` back to `warn`, or removes a tool from `tools` |

Add a `CLAUDE.md` and the commit stops:

```text
$ node .agents/kit/agent-docs.mjs check
K2 error: CLAUDE.md exists; it stops Claude loading AGENTS.md → move its content into AGENTS.md (Claude-only notes go in .claude/rules/claude.md) and delete it
```

A clean repo prints nothing and exits 0.

The `lite` profile runs the commit checks only; `full` adds the `commit-msg` and `pre-push` hooks.
Switching later is a one-line edit to `.agents/kit/config.json`; going from `full` to `lite` is the
owner's edit, since the guard denies an agent.

The kit checks shape and reports untouched spokes; it does not check that a spoke's content is correct. Review does.

## Where the rules come from

Some rules follow a limit a tool has; the rest are this kit's taste. "Measured" means checked in a lab
run against the tool. "Documented" means the vendor's docs say so and nobody here measured it.

| Rule | Basis | Source | Change it with |
| --- | --- | --- | --- |
| No `CLAUDE.md` or `CLAUDE.local.md` (K2) | measured, and documented | lab run on Claude Code 2.1.337; [Claude Code's memory docs](https://code.claude.com/docs/en/memory): "By default, Claude reads AGENTS.md only when you have no CLAUDE.md in your working directory or above it" | not configurable |
| Hub at most 23,900 bytes after includes, warning from 22,000 (K1) | measured: agy cuts at 24,000 | lab run on agy 1.5.25; the 100-byte margin and the warning level are taste | `budget.maxBytes`, `budget.warnBytes`; only with `agy` in `tools` |
| Each `AGENTS.md` chain under 32,768 bytes (K1) | documented, not measured | [Codex's docs](https://developers.openai.com/codex/guides/agents-md): 32 KiB by default, configurable in Codex | `budget.codexChainBytes`; only with `codex` in `tools` |
| Hub under 200 lines (K1) | documented as advice, not a limit | Claude Code's memory docs: "target under 200 lines per CLAUDE.md file" | `budget.maxLines`; only with `claude-code` in `tools` |
| Law lines at most 300 characters (K6) | taste | | `lawLineMaxChars` |
| A `Rules-Changed:` trailer when a law line goes | taste | | `"rulesChangedTrailer": "off"` (kit 2.2.0+), or `"profile": "lite"`; the owner sets either, the guard denies an agent |
| `covers:` frontmatter and the Domains index (K8) | taste | | `"profile": "lite"` drops K8 |
| The guard protects the kit's own files and hooks | taste: a design choice | | not configurable |
| A stale spoke fails the push (strict) | taste | | `--staleness strict` on install, or `staleness` in `config.json`; only the owner moves it back to `warn` |
| Node 22 or newer | the floor CI tests (Node 22 and 24), not a measured need | | not configurable |

## Cursor and Copilot

Nothing here was measured on Cursor or Copilot. What follows is what their docs said on 2026-12-08.

- **Cursor**'s rules-docs URL (`cursor.com/docs/context/rules`) now answers with a permanent redirect
  (HTTP 308) to xAI's Grok Build docs, so the only current docs describe Grok Build, not a product named
  Cursor. Per those pages, it reads `AGENTS.md` at the root and in subdirectories and combines a nested
  file with its parents ([rules](https://docs.grok.com/build/agents-window/rules)), and it reads
  `CLAUDE.md` the same way ([help](https://docs.grok.com/build/agents-window/help/customization/rules)),
  so K2 changes nothing for it. Its Terminal UI loads every `.claude/rules/*.md` in full each session, which includes the
  kit's directory adapters and `.claude/rules/claude.md` with your Claude-only notes; its docs don't
  say whether it honors their `paths:` scoping or `@` imports.
- **Copilot**'s coding agent reads `AGENTS.md`, nested ones included
  ([changelog](https://github.blog/changelog/2025-08-28-copilot-coding-agent-now-supports-agents-md-custom-instructions)),
  and "the nearest `AGENTS.md` file in the directory tree will take precedence"
  ([GitHub's docs](https://docs.github.com/copilot/how-tos/custom-instructions/adding-repository-custom-instructions-for-github-copilot)).
  The docs don't say whether the root hub still loads under a nested file, so a directory `AGENTS.md`
  may hide the hub's laws from Copilot. Copilot in VS Code reads a root `AGENTS.md`
  ([VS Code docs](https://code.visualstudio.com/docs/copilot/customization/custom-instructions)).
- Neither gets the in-loop guard. The kit wires no `.cursor/hooks.json` or `.github/hooks/`, though
  both products now offer `preToolUse` hooks that could carry it. No budget covers a size limit of
  theirs, since neither documents one.
- The git hooks run for them once they are enabled in that clone (husky's install, or
  `git config core.hooksPath .githooks`). The reminder to enable them is a Claude Code session-start
  notice, which Cursor and Copilot users never see. CI, when it is on, runs whatever the editor.

## What it installs, and how to remove it

The installer writes these into your repo, and you commit them:

| Path | What it is |
| --- | --- |
| `.agents/kit/` | the kit: 29 files, about 170 KB, no dependencies beyond Node |
| `.agents/kit/config.json` | your settings: profile, budgets, tools, reference check |
| `.claude/settings.json` | a `PreToolUse` guard on Write, Edit and shell calls, a `SessionStart` version notice, and `claudeMdExcludes` for vendored directories |
| `.agents/hooks.json` | the same guard for agy, plus directory-rule delivery (only with `--tools agy`) |
| your git hooks | one line ending in `# agent-docs` in husky's hooks, or in `.githooks/` when the repo has no husky |
| `.claude/rules/<dir>.md` | a generated rules adapter for each directory `AGENTS.md` (Claude Code only) |
| `AGENTS.md` | a short block between `<!-- agent-docs:begin -->` and `<!-- agent-docs:end -->` |
| `docs/agents/maintaining-agent-docs.md` | how to maintain the docs, for humans and agents |
| `.gitattributes` | LF line endings for the hook files |
| `.github/workflows/agent-docs.yml` | opt-in: a GitHub Actions check on pull requests, written only when `config.json` sets `"ci": "github"` |

This table and the "Files the kit writes" list in `skills/agent-docs/SKILL.md` change together. Commit
before you install or upgrade: `sync` overwrites an uncommitted edit inside a part the kit owns.

Cost: the guard starts one Node process per Write, Edit or shell call. On a Windows laptop that took
150 to 200 ms per call, about 80 ms of it Node's own startup. Read calls run nothing.

To remove the kit, do it yourself rather than through an agent, because the guard blocks agents from
editing kit-owned files. In one commit, delete `.agents/kit/`, the lines ending in `# agent-docs` in
your git hooks, the kit's entries in `.claude/settings.json` and `.agents/hooks.json`, the generated
`.claude/rules/<dir>.md` adapters, the `agent-docs` block in `AGENTS.md`,
`docs/agents/maintaining-agent-docs.md` (and drop or repoint the hub's "keep docs current" line, which
links to it), the `# agent-docs` section of `.gitattributes` and, if you turned CI
on, `.github/workflows/agent-docs.yml`. The hook line has
to go in the same commit as the kit: while HEAD still has the kit, the hook refuses a commit that lacks
it. Your hub and spokes are plain Markdown and stay.

## How it was tested

- Five eval scenarios, three runs each, all passing on kit 2.0.0 with Claude Code: splitting a 400-line
  README, documenting a repo from nothing, leaving a well-documented repo alone, a 27 KB multi-tool
  upgrade with a `CLAUDE.md` to retire, and a small Claude-only repo. The scenarios and assertions are
  in [`evals.json`](skills/agent-docs/evals/evals.json); the grading harness is not in this repo yet.
- 565 tests (kit, scripts and skill frontmatter), run in CI on Ubuntu and Windows with Node 22 and 24.
- One production rollout so far, shown in [Before and after](#before-and-after).

## Limits

- Cursor and Copilot read the hub but get no guard; see [Cursor and Copilot](#cursor-and-copilot).
- The Antigravity IDE is assumed to behave like the agy CLI; a per-contributor canary step checks it
  on each machine.
- Claude Code launched in a subdirectory runs none of the repo's hooks, so the guard is off there.
  Launch it at the repo root.
- The guard is best-effort against an agent working around it. The git hooks and CI are the backstop.
- The collection is on 0.x until the kit has run cleanly on more repos, so a minor release can break
  things.

## Skills

| Skill | What it does |
| --- | --- |
| [agent-docs](skills/agent-docs/SKILL.md) | Restructures or creates a codebase's docs as a hub (`AGENTS.md`) linking to per-subsystem spokes written from an audit of the code, and installs the kit. |

## Versions

Releases are `vX.Y.Z` tags with a GitHub release, cut from `main` by CI from conventional commits.
The tag versions the collection of skills; `kit/VERSION` versions the kit a skill installs,
separately. Each kit upgrade ships a `MIGRATIONS.md` entry, and a session-start hook gives notice when the skill on your machine carries a newer kit than the repo has installed.

## Contributing

Contributors and AI agents: read [AGENTS.md](AGENTS.md) first. Setup, the test gate and commit rules are
in [CONTRIBUTING.md](CONTRIBUTING.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
