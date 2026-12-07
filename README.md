# agent-tenets

Private skills for coding agents, plus the kit that the docs skill installs into a repository.

## Install

```bash
npx skills add Glitchr/agent-tenets -g -a claude-code -a antigravity-cli
```

Add `-a codex` for Codex. On Windows without symlink rights, add `--copy`. Always pass `-g`: a project-level install puts the skill inside the repo you are documenting.

```bash
npx skills update -g   # update
npx skills check       # check for newer versions
```

## Skills

| Skill | What it does |
| --- | --- |
| [agent-docs](skills/agent-docs/SKILL.md) | Restructures or creates a codebase's docs as a hub (`AGENTS.md`) linking to per-subsystem spokes written from an audit of the code. |

## Versions

Releases are `vX.Y.Z` tags with a GitHub release, cut from `main` by CI from conventional commits. The collection stays on 0.x until the kit has run on real repos. The tag versions the collection of skills; `kit/VERSION` versions the kit a skill installs, separately.
