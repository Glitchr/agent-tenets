# Security

## Reporting a vulnerability

Report it privately through GitHub: **Security → Report a vulnerability** on this repository. Please
don't open a public issue for it. You'll get a reply within a week.

Only the latest release is supported. A fix ships as a new kit version; repos pick it up by rerunning
the installer (`install-kit.mjs`), and a session-start notice tells them a newer kit is available.

## What the kit runs on your machine

The agent-docs kit is installed into your repo and runs with your user's permissions:

- **Git hooks** (`pre-commit`, plus `commit-msg` and `pre-push` on the `full` profile) run
  `node .agents/kit/agent-docs.mjs`, which reads tracked files and git metadata and can rewrite the
  kit's generated files (`check --fix`, `sync`).
- **The guard** (`.agents/kit/guard.mjs`) runs before each agent Write, Edit or shell call in Claude Code
  and agy. It reads the tool call from stdin and the repo's files, and prints allow or deny. It makes no
  network calls and writes nothing.
- **The version notice** runs at session start and reads `VERSION` files under your home directory.

The kit has no runtime dependencies beyond Node 22+, and it never contacts the network.

## The guard's threat model

The guard is a seatbelt for well-meaning agents, not a sandbox. It stops common mistakes: creating a
`CLAUDE.md`, growing `AGENTS.md` past its budget, editing kit-owned files, and skipping the git hooks.
It reads `--no-verify`, `HUSKY=0`, `core.hooksPath`, substitutions, `eval`, heredocs fed to a shell and
`NODE_OPTIONS` preloads in shell calls (a heredoc body is data only when a reader such as `cat`, `git`,
`python` or `node` owns it), and it denies writes to the git dir and to Claude settings that would set `disableAllHooks`
or `env` that turns the hooks off (`HUSKY=0`, `GIT_CONFIG_*`, a `NODE_OPTIONS` preload). In
`.agents/kit/config.json` it denies an edit that turns `ci` off, switches `profile` from `full` to
`lite`, turns `rulesChangedTrailer` off, moves `staleness` or `referenceCheck` back to `warn`, or
removes `claude-code`, `agy` or `codex` from `tools`. Its file rules
cover Write and Edit calls only: a file that a shell command writes (a redirect, `sed -i`, `cp`) is not
checked, and neither is a shell variable such as `PATH` or `GIT_EXEC_PATH` that changes which programs
the hooks run. An agent that is determined to get around it can, for example by writing a script file
and running it. The local git
hooks run on the same machine as the agent, so a check that runs elsewhere is the real backstop. Set
`"ci": "github"` in `.agents/kit/config.json` and run `sync`: it writes `.github/workflows/agent-docs.yml`,
which runs `check --staged` on pull requests, plus the `Rules-Changed:` trailer rule over the pull request's commits and the spoke staleness report against its base. It becomes a gate only after three owner steps:

1. Make the `agent-docs` check required in branch protection or a ruleset.
2. Review changes to that workflow, `.agents/` and `.claude/` as code; a CODEOWNERS entry does it.
3. Leave its action versions to kit upgrades: a Dependabot or Renovate bump of that file fails the check.

The workflow runs the kit from the pull request itself, so it catches a skipped hook, not a pull request
that also rewrites the kit or the workflow; step 2 covers that. The trailer rule (full profile, trailer rule on)
and the staleness report run on pull requests only, not in merge-queue runs, whose squash commit can drop
the pull request's trailers; staleness fails the check only under `"staleness": "strict"`, otherwise it
prints.

The git hooks and the guard fail open: an internal error in the kit allows the action instead of blocking
your work. That is deliberate; a bug in a docs tool should never stop a commit. The CLI as CI runs it fails
closed. A git hook that cannot find `node` skips with a warning when `"ci": "github"` (CI re-runs the
checks, if the adopter makes that check required) and refuses the commit otherwise. A report that the guard can
be bypassed is welcome, and we treat one that needs no deliberate evasion as a bug.
