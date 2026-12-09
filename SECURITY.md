# Security

## Reporting a vulnerability

Report it privately through GitHub: **Security → Report a vulnerability** on this repository. Please
don't open a public issue for it. You'll get a reply within a week.

In scope:

- the kit or the guard blocking a common, legitimate command;
- a git hook or guard entry point that fails closed on an internal error;
- the CLI failing open in CI, so that a kit crash or bad input lets a required check pass;
- the kit making a network call, or writing a file, that this page says it does not;
- the CI workflow passing a change that the local hooks would have refused.

Out of scope, because the sections below say they are possible:

- a command crafted to slip past the guard;
- an agent that defeats the CI gate with the owner's own credentials, for example by rewriting the
  workflow in the same pull request.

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
- **Install and `sync`** write the files in the README's
  [What it installs](README.md#what-it-installs-and-how-to-remove-it) table and change how git and the
  agent tools run in your repo. Commit first: `sync` overwrites an uncommitted edit inside a part the kit
  owns, and everything it writes is recoverable from git once committed.
- **The version notice** runs at session start and reads `VERSION` files under your home directory.

The kit has no runtime dependencies beyond Node 22+, and it never contacts the network.

## The guard's threat model

The guard catches accidents by well-meaning agents. It is not a security boundary. The agent vendors say
the same of their own command rules: Claude Code's
[permissions docs](https://code.claude.com/docs/en/permissions) call argument-matching Bash rules fragile
and say a deny rule "isn't a security boundary around the program", its
[sandbox](https://code.claude.com/docs/en/sandboxing) does not run on native Windows, and Codex labels
its prefix-matched [command rules](https://learn.chatgpt.com/docs/agent-configuration/rules) experimental.

What it stops: creating a `CLAUDE.md`, growing `AGENTS.md` past its budget, editing kit-owned files, and
skipping the git hooks. It reads `--no-verify`, `HUSKY=0`, `core.hooksPath`, substitutions, `eval`,
heredocs fed to a shell and `NODE_OPTIONS` preloads in shell calls (a heredoc body is data only when a
reader such as `cat`, `git`, `python` or `node` owns it). It denies writes to the git dir and to Claude
settings that would set `disableAllHooks` or `env` that turns the hooks off (`HUSKY=0`, `GIT_CONFIG_*`, a
`NODE_OPTIONS` preload). In `.agents/kit/config.json` it denies an edit that turns `ci` off, switches
`profile` from `full` to `lite`, turns `rulesChangedTrailer` off, moves `staleness` or `referenceCheck`
back to `warn`, or removes `claude-code`, `agy` or `codex` from `tools`.

What it does not stop: its file rules cover Write and Edit calls only, so a file that a shell command
writes (a redirect, `sed -i`, `cp`) is not checked, and neither is a shell variable such as `PATH` or
`GIT_EXEC_PATH` that changes which programs the hooks run. An agent that is determined to get around it
can, for example by writing a script file and running it. New deny rules are accepted only as fixes for
accidents seen in real sessions ([Testing the guard](CONTRIBUTING.md#testing-the-guard)), not to chase
deliberate evasion.

The guard's config rules cover only `ci`, `profile`, `rulesChangedTrailer`, `staleness`, `referenceCheck` and `tools`,
so an agent can still widen `referenceAllowlist` (for example `"**"`), raise a `budget` value or `lawLineMaxChars`, or add
`vendored` entries in `config.json`. The CI gate does not catch these, because it judges a pull request with
that pull request's own config; owner review of `.agents/` changes (step 2 of [the CI gate](#the-ci-gate)) does.
An agent can also create a `.husky/` directory, which moves the kit's hook ownership from `.githooks/` to
`.husky/` and lets it drop the `# agent-docs` line from `.githooks/*`. The CI gate's `check --staged` flags a
`.husky/` directory whose hooks lack that line, and owner review of `.githooks/` and `.husky/` (step 2) covers
the rest. The guard checks `core.hooksPath` against the repo it is installed in, whatever directory the shell
has changed into, so a command run in a different repo is judged against the wrong repo's hooks and can be
refused or allowed wrongly. That is local git config no review sees; the CI gate re-checks what the skipped
hooks would have checked. Under the guard freeze these stay unfixed.

## The CI gate

The git hooks run on the same machine as the agent, so a check that runs elsewhere is the backstop. Set
`"ci": "github"` in `.agents/kit/config.json` and run `sync`: it writes
`.github/workflows/agent-docs.yml`, which runs `check --staged` on pull requests, plus the
`Rules-Changed:` trailer rule over the pull request's commits and the spoke staleness report against its
base. It becomes a gate only after three owner steps:

1. Make the `agent-docs` check required in branch protection or a ruleset.
2. Review changes to that workflow, `.agents/`, `.claude/` and the git hook directories (`.githooks/`,
   `.husky/`) as code; a CODEOWNERS entry does it.
3. Leave its action versions to kit upgrades: a Dependabot or Renovate bump of that file fails the check.

The gate catches the result of a skipped hook, not the act of skipping it. The workflow runs the kit from
the pull request itself, so it does not catch a pull request that also rewrites the kit or the workflow;
step 2 covers that for human review. An agent that can push and merge with the owner's credentials can
still get past it: giving agents separate credentials that cannot merge is the step for anyone who needs
that. The trailer rule (full profile, trailer rule on) and the staleness report run on pull requests
only, not in merge-queue runs, whose squash commit can drop the pull request's trailers; staleness fails
the check only under `"staleness": "strict"`, otherwise it prints.

## Failure modes

- The git hooks and the guard fail open on an internal error (`kit/lib/entry.mjs`): a bug in the kit
  allows the action instead of blocking your work, because a docs tool should never stop a commit.
- The CLI as CI runs it (no `--hook`) fails closed, exit 1, so a kit crash never passes a required check.
- A git hook that cannot find `node` skips with a warning when `"ci": "github"` (CI re-runs the checks,
  if the adopter made that check required) and refuses the commit otherwise.
