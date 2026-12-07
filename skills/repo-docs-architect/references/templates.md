# Templates

Reusable scaffolding for the audit (step 3), the spokes (step 5), and the hub (step 7). Adapt freely —
these are starting points, not rigid forms.

## Audit-agent prompt (one read-only explore agent per domain)

Fill the `<…>` placeholders. The goal is a structured, code-accurate report you can write a doc from —
so insist it reads source, not prose, and that it flags drift.

```
You are auditing the <DOMAIN> subsystem of <one-line project description>
(repo root: <ABS PATH>) so I can write an accurate architecture doc. Read the REAL code —
do not trust existing prose.

Scope to read (thorough):
- <the dirs/files for this domain — entry points, core logic, data/IO, config, and tests; use
  whatever this stack actually uses, e.g. handlers/modules/packages/migrations/components>

For drift-checking, also read these sections of the existing docs: <hub file + section refs>.

Return a STRUCTURED report (concise but complete, file paths for everything):
1. PUBLIC SURFACE — every route/page/action/component/hook/RPC/table for this domain, path + one-line purpose.
2. DATA FLOW — step-by-step how a request/action moves through the code; name functions/files at each step.
3. KEY FILES — path + one-line purpose.
4. GOTCHAS / non-obvious rules an agent must know.
5. DRIFT — anything the current docs state that is wrong, stale, or missing vs the actual code.
6. OPEN TODOS visible in code/config (incl. operator/human-gated steps).

Do NOT write or edit any files. Read-only.
```

When dispatching several in parallel, send them in one batch so they run concurrently. Each agent's
report stays out of your main context until it returns — that's the point.

## Spoke doc skeleton (`docs/architecture/<domain>.md`)

```markdown
# <Domain Title>

<1–2 sentence what-this-is. Note the boundary with adjacent docs and cross-link them.>
Related: [other-spoke.md](other-spoke.md).

## Public surface

| File | Purpose |
| --- | --- |
| `path/to/thing.ts` | one-line purpose |

**Contracts it owns:** <the durable interfaces this domain defines — data models, schemas, events,
APIs, CLI commands, file formats — whatever applies. Omit if none.>

## Flow / how it works

<Step-by-step data/control flow, naming files + functions. Use a numbered list for pipelines.>

## Sub-flows (if any)

<Resolution chains, provider mappings, conventions specific to this domain.>

## Gotchas

- <non-obvious rule + why it matters; link to a memory/issue if relevant.>

## Status / not yet built (if relevant)

<What's shipped vs operator-gated vs deferred.>

## Drift fixed vs old docs

<What the old docs got wrong/stale/missing, now corrected here. This is the audit trail.>
```

## Hub skeleton (`AGENTS.md` / `CLAUDE.md`)

Keep it to the always-on laws + the index. Aim for a couple-minute read.

```markdown
# <PROJECT> — Project Intelligence / Agent Guide

> Read this before writing code. It's the hub: strict always-applicable laws live here; deep
> "how each subsystem works" docs live in `docs/architecture/` and are linked below. Load the spoke
> for what you're touching — don't re-read the whole codebase.

**Agent tooling:** <the step-1 answer, e.g. "Claude Code, Codex CLI, Antigravity (agy)">. This file is
the single source of rules for all of them; `<CLAUDE.md / other pointer files>` exist only to load it.

## Domains index — start here

| You're touching… | Read |
| --- | --- |
| Where does a new file go? (repo layout) | [docs/architecture/project-structure.md](docs/architecture/project-structure.md) |
| <subsystem one-liner> | [docs/architecture/<domain>.md](docs/architecture/<domain>.md) |
| … | … |

## 1. Core stack & identity
<language(s), runtime, build/dep tooling, key frameworks/libs, mission — terse. Whatever this project is.>

## 2. Coding standards & conventions
<the rules that apply across THIS codebase: formatting/lint, typing, module/file organization limits,
testing approach, error handling, dependency/config conventions. Include only what's real; link to the
relevant spoke for depth. Don't import conventions from other ecosystems.>

## 3. Critical rules — apply to ALL code (load every session)
<the project's high-stakes always-on rules, kept INLINE so they load every session: input validation,
authn/authz, secrets handling, data-safety / irreversible operations, and any "never do X". Adapt to
what THIS project actually has — a CLI's critical rules differ from a payments service's. Point to the
relevant spoke for mechanics.>

## 4. Git & workflow
<commit conventions, branch/approval rules, "never auto-commit", + the Keep-docs-current rule (below).>

### Keep docs current (after committing/pushing)
After committing/pushing, update docs if the change merits it: subsystem behavior → the matching
`docs/architecture/` spoke; a strict law / new subsystem → this file (new subsystem also gets a spoke +
an index row); feature shipped → the status doc. Trivial changes need no update — use judgment.

## 5. Agent orchestration & skills (if the project uses them)
<which specialized agents/skills to use for what.>

## 6. Specs and plans get a review loop (ONLY if the user already has this habit — step 9)
<Omit this whole section for a user/project with no standing review-loop rule; don't introduce the habit
here. If they have one, name it concretely — the actual subagent/mode Claude Code resumes, and what other
tools do instead (a separate reviewer agent, or a cold read-only pass) — and point to
docs/agents/plan-review.md for this repo's own mandatory checks, e.g.:>

Before asking the user to approve a design spec or an implementation plan, run an adversarial review loop
on it and keep going until the reviewer returns CLEARED (zero BLOCKER and zero SHOULD-FIX). Don't wait to
be asked. Use **design** mode for specs (intent, security/grants, data semantics, external consumers,
deploy safety, UX states) and **plan** mode for implementation plans (all of that applied to the plan's
code, plus hallucinated APIs, edit anchors, tests failing/passing for the stated reason, runnable
verification, and cross-task interface consistency). The project-specific checks the reviewer must add
are in [docs/agents/plan-review.md](docs/agents/plan-review.md).
```

## docs/agents/plan-review.md (only alongside hub section 6 above — step 9)

This repo's own mandatory checks for the reviewer — distilled from the domain audits in steps 2–4, not
generic advice restating what "design mode" or "plan mode" already do.

```markdown
# Plan review — project-specific checks

Mandatory, on top of the reviewer's default design/plan checks. Cite file paths.

## <Domain 1, e.g. "Security & grants">
- <a concrete pattern this repo relies on that a generic review would miss, and why breaking it is
  dangerous here specifically — e.g. a RLS helper every table policy must reuse, a webhook's shared-secret
  auth, a role that must never get a new grant.>

## <Domain 2, e.g. "Data semantics">
- <a landmine specific to this schema — a column with more than one meaning, a soft-delete convention, a
  status field with aliases spread across call sites.>

## <Domain 3, e.g. "External consumers / deploy safety">
- <anything a plan could get right in isolation but wrong against a consumer or deploy step this repo
  actually has — a webhook contract, a migration order constraint, a cache another service reads.>
```

## Per-tool wiring files (step 8)

Create only the files for tools step 1 named, plus the README callout. Each is thin and points at the
hub; never duplicate hub content into them.

`CLAUDE.md` (repo root, when the team uses Claude Code and the hub is `AGENTS.md`). The first line is an
import, which Claude Code loads into context; a sentence asking Claude to read `AGENTS.md` doesn't load it:

```markdown
@AGENTS.md

<!-- Claude Code skips its native AGENTS.md load whenever this file exists, so the import above is
what loads the rules. Put Claude-only additions below this comment; shared rules go in AGENTS.md. -->
```

`GEMINI.md` (repo root, only when someone still uses Gemini CLI; Antigravity needs none):

```markdown
@./AGENTS.md

<!--
Gemini CLI reads GEMINI.md by default, not AGENTS.md, so this file exists purely to pull it in via the
@import above. If your Gemini CLI build doesn't resolve @imports, open AGENTS.md directly and read it
before doing anything else in this repo — it is the source of truth, not this file.
-->
```

`.github/copilot-instructions.md` (only when the team uses GitHub Copilot):

```markdown
# Copilot instructions

Before doing anything in this repository, read [`AGENTS.md`](../AGENTS.md) at the repo root and follow
it. It is the source of truth for the stack, the rules that apply everywhere, and the index of deeper
docs. This file exists only because GitHub Copilot doesn't read `AGENTS.md` on its own — everything else
lives there, not here.
```

README callout (near the top, right after the title/one-liner):

```markdown
> **Contributors and AI agents:** read [`AGENTS.md`](AGENTS.md) first. It has the stack, the rules that
> apply everywhere, and links to deeper docs under `docs/architecture/`.
```

## docs/architecture/README.md (index)

A short index file in the docs dir listing every spoke with a one-line description, plus a note that
docs are written from the code and the code wins on conflict. Mirrors the hub's Domains index so the
docs directory is self-describing when browsed directly.
