# agent-tenets

[![release](https://img.shields.io/github/v/release/Glitchr/agent-tenets)](https://github.com/Glitchr/agent-tenets/releases)
[![tests](https://github.com/Glitchr/agent-tenets/actions/workflows/release.yml/badge.svg)](https://github.com/Glitchr/agent-tenets/actions/workflows/release.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

An Agent Skill that turns a repo's docs into a short `AGENTS.md` that Claude Code, Codex and
Antigravity load natively, plus one doc per subsystem written from the code, and installs a kit of checks, git hooks and agent guards
that keeps them that way.

Measured on Claude Code and Antigravity's agy CLI. Codex reads the same `AGENTS.md` natively, and the
kit enforces its size limit too.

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
stop reading it in full without telling you: agy cuts the file at 24,000 bytes, and Codex stops at
32,768 bytes across the `AGENTS.md` files it concatenates. Long lines hide the size, so a 110-line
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
| `commit-msg` | a commit that removes or rewrites a law line needs a `Rules-Changed:` trailer saying why |
| `pre-push` | lists spokes whose `covers:` files changed without them |
| each Write, Edit or shell call | the guard denies creating `CLAUDE.md`, growing the hub past budget, editing kit-owned files, and `--no-verify` or `HUSKY=0` |

Add a `CLAUDE.md` and the commit stops:

```text
$ node .agents/kit/agent-docs.mjs check
K2 error: CLAUDE.md exists; it stops Claude loading AGENTS.md → move its content into AGENTS.md (Claude-only notes go in .claude/rules/claude.md) and delete it
```

A clean repo prints nothing and exits 0.

The `lite` profile runs the commit checks only; `full` adds the `commit-msg` and `pre-push` hooks.
Switching later is a one-line edit to `.agents/kit/config.json`.

## What it installs, and how to remove it

The installer writes these into your repo, and you commit them:

| Path | What it is |
| --- | --- |
| `.agents/kit/` | the kit: 29 files, about 170 KB, no dependencies beyond Node |
| `.agents/kit/config.json` | your settings: profile, budgets, tools, reference check |
| `.claude/settings.json` | a `PreToolUse` guard on Write, Edit and shell calls, a `SessionStart` version notice, and `claudeMdExcludes` for vendored directories |
| `.agents/hooks.json` | the same guard for agy, plus directory-rule delivery (only with `--tools agy`) |
| your git hooks | one line ending in `# agent-docs` in husky's hooks, or in `.githooks/` when the repo has no husky |
| `AGENTS.md` | a short block between `<!-- agent-docs:begin -->` and `<!-- agent-docs:end -->` |
| `docs/agents/maintaining-agent-docs.md` | how to maintain the docs, for humans and agents |
| `.gitattributes` | LF line endings for the hook files |
| `.github/workflows/agent-docs.yml` | opt-in: a GitHub Actions check on pull requests, written only when `config.json` sets `"ci": "github"` |

Cost: the guard starts one Node process per Write, Edit or shell call. On a Windows laptop that took
150 to 200 ms per call, about 80 ms of it Node's own startup. Read calls run nothing.

To remove the kit, do it yourself rather than through an agent, because the guard blocks agents from
editing kit-owned files. In one commit, delete `.agents/kit/`, the lines ending in `# agent-docs` in
your git hooks, the kit's entries in `.claude/settings.json` and `.agents/hooks.json`, the
`agent-docs` block in `AGENTS.md`, the `# agent-docs` section of `.gitattributes` and, if you turned CI
on, `.github/workflows/agent-docs.yml`. The hook line has
to go in the same commit as the kit: while HEAD still has the kit, the hook refuses a commit that lacks
it. Your hub and spokes are plain Markdown and stay.

## How it was tested

- Five eval scenarios, three runs each, all passing on kit 2.0.0 with Claude Code: splitting a 400-line
  README, documenting a repo from nothing, leaving a well-documented repo alone, a 27 KB multi-tool
  upgrade with a `CLAUDE.md` to retire, and a small Claude-only repo. The scenarios and assertions are
  in [`evals.json`](skills/agent-docs/evals/evals.json); the grading harness is not in this repo yet.
- 406 kit tests, run in CI on Ubuntu and Windows with Node 22 and 24.
- One production rollout so far, shown in [Before and after](#before-and-after).

## Limits

- Cursor and Copilot read no file the kit generates. The hub names them as unsupported.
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
