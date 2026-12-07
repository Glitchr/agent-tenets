---
name: repo-docs-architect
description: >-
  Restructure or create a codebase's documentation as a navigable hub-and-spoke model: a lean
  always-on agent-instructions hub (AGENTS.md or CLAUDE.md) linking to per-subsystem deep-dive docs
  written from an audit of the real code, plus a project-structure doc and a "keep docs current" rule.
  Use whenever the user wants to organize, restructure, consolidate, or create
  project/architecture/onboarding docs — e.g. "our docs are outdated / a mess / spread out", "split
  this giant AGENTS.md / CLAUDE.md", "document how this codebase works", "create architecture docs",
  "make docs an LLM can navigate", "so I stop re-explaining the project every session", or "write a
  CLAUDE.md/AGENTS.md". Trigger even without the words "hub-and-spoke" — any request to make a
  codebase's docs accurate and navigable for humans and AI agents counts. NOT for: generating API
  reference from a spec, fixing a docs-site build, adding docstrings/inline comments, explaining one
  function, translating docs, or marketing content.
---

# Repo Docs Architect

Turn a project's docs into a **hub-and-spoke** system that stays accurate and is cheap for an LLM to
navigate:

- **The hub** — the always-loaded agent-instructions file. `AGENTS.md` by default, because Claude Code,
  Codex, Antigravity and Cursor all read it natively; `CLAUDE.md` is the hub only when step 1 confirms
  the team uses Claude Code and nothing else. It holds only the *strict, always-applicable laws* (stack,
  conventions, security rules, git workflow) plus a **Domains index**: a table linking each subsystem to
  its spoke.
- **The spokes** — one deep-dive doc per subsystem in a docs directory (default `docs/architecture/`),
  each written **from the actual code** and noting file paths so it's a jump-off point, not prose.

**Why this shape.** A 900-line monolithic instructions file is loaded in full every session whether the
task touches auth or billing — expensive context, and impossible for a human to navigate. Hub-and-spoke
means an agent loads the laws + the *one* spoke it needs; a human gets a "how does X work" page to jump
to. The constraint that pays off: spokes are written from the code, so they catch the drift that
accumulates in hand-maintained prose.

This skill is **process, not a fixed template** — adapt the domain list, depth, and structure to the
project. The full templates live in [references/templates.md](references/templates.md); read it when you
reach the audit and writing phases.

**Match the structure to the project's size — the hub-and-spoke is a ceiling, not a default.** It pays
off for a codebase with several distinct subsystems and a doc that's grown unwieldy. For a small,
single-subsystem project (a tiny CLI, a one-purpose library, a few hundred lines), forcing a hub +
`docs/architecture/` tree is *over-documentation* — it buries a handful of trivial modules under
navigation scaffolding and makes the docs worse, not better. Scale the output down honestly:

- **One subsystem / very small** → a strong `README.md` (usage + how-it-works) and at most one
  `ARCHITECTURE.md`. Do **not** create a hub file or a `docs/architecture/` directory just to follow the
  pattern. Note in the README how docs would grow (a hub + spokes) *if* the project gains subsystems.
- **A few subsystems** → a lean hub + a handful of spokes.
- **Many subsystems / a large monolith doc** → the full hub-and-spoke with a project-structure doc.

When unsure, ask the user, or pick the lighter option — you can always grow docs later; over-built
scaffolding is harder to walk back.

## Process

### 0. Read the current state and assess honestly

Read the existing hub file(s) (`AGENTS.md`, `CLAUDE.md`, `README`, any `docs/`, `ROADMAP`/status files)
and the git status/recent commits. Then **tell the user the truth about what's actually wrong** — don't
just accept the framing. Common real diagnoses:

- "Outdated" often means *structurally* unwieldy (a monolith), not content-stale. Say so if that's the case.
- Sometimes the docs are fine and the ask is over-scoped. Sometimes there are no docs at all and you're creating from scratch.

Distinguishing these changes the work, so lead with the diagnosis before proposing structure.

### 1. Agree the structure (don't assume)

Use the question tool to settle the decisions that shape everything downstream. Lead each with your
recommendation and reasoning:

- **Where the spokes live** and the hub's relationship to them (default: `docs/architecture/` + a lean hub; alternatives: flat `docs/`, or "reorganize the monolith in place" if they don't want new files).
- **Granularity / the spoke list** — propose a concrete list and ask if it's right, coarser, or finer.
- **What happens to status/backlog docs** (ROADMAP, CHANGELOG) — usually "leave alone, fix only factual drift".
- **Verification depth** — deep per-domain code audit (recommended; matches "document what's true") vs. reorganize existing prose with spot-checks.
- **Which AI coding tools the team uses** — REQUIRED, asked every time as a multi-select (Claude Code,
  Codex CLI, Antigravity / `agy`, Cursor, GitHub Copilot, Gemini CLI, other). An existing `CLAUDE.md` or
  `AGENTS.md` shows you one person's tool, not the team's. The answer decides the hub filename (step 7),
  the per-tool wiring (step 8) and the per-tool load check (step 12), and it is recorded in the hub's
  "Agent tooling" line so the next run knows which pointer files are deliberate.

### 2. Enumerate the domains

Group by **"a subsystem someone actually works on,"** not by directory, and **derive the list from this
project's actual domains** — not from a fixed menu. Fold tightly-coupled features into their parent (a
sub-feature that's always edited alongside its pipeline belongs *in* that pipeline's doc, not a separate
file). The right spokes depend entirely on what the project is:

- a web app might split into auth, its core pipeline(s), billing, the API, admin, the data model;
- a CLI into command dispatch, config, and the output/rendering path;
- a library into its public API surface, internals, and extension points;
- a data/ML pipeline into ingestion, transforms, training/serving, and storage;
- a game into the loop, entity/state model, rendering, and assets.

Whatever the stack (TypeScript, Python, Go, Rust, a monorepo, infra-as-code…), pick spokes a person
would actually open as a unit, plus a **project-structure** "where does new code go" doc. Aim for the
fewest spokes that still cleanly separate concerns.

### 3. Audit each domain from the real code

For each domain, **read the actual source — routes, handlers, adapters, hooks, migrations, tests — not
the old prose.** This is where drift gets caught and where most of the value is.

- If you can dispatch parallel agents, send one read-only explore agent per domain (they run
  concurrently and keep your own context clean). Use the audit-agent prompt in
  [references/templates.md](references/templates.md): it asks each agent for public surface, data flow,
  key files w/ paths, gotchas, **drift vs the old docs**, and open TODOs, and tells it to read code not prose.
- If you can't dispatch agents (or they can't nest), do the audit inline, one domain at a time.

### 4. Verify before you write

Audits — especially several parallel ones — will disagree or assert things confidently wrong. **When two
sources conflict, or a claim is load-bearing (a column name, an RPC's existence, which package is used),
check it against the code yourself before it goes in a doc.** "Do not assume" is the whole point of
writing from the code; a confidently-wrong doc is worse than none.

### 5. Write each spoke

Use the spoke skeleton in [references/templates.md](references/templates.md). Keep them **tight and
high-signal**: a one-line purpose + cross-links, a file/surface table with **paths**, the data flow in
steps, gotchas, and a short **"Drift fixed vs old docs"** section recording what the old docs got wrong
(this is the audit trail that justifies the rewrite and helps reconcile status docs later). Match the
project's voice. Don't pad.

### 6. Write the project-structure doc

A "where does a new file go?" reference: the directory tree, what each top-level dir holds, and a
checklist mapping new-thing → location — using **whatever recurring units this project has** (a new
module, command, endpoint, migration, test, package, model, etc.), not a fixed web-centric list. Note
any intentional irregularities so nobody "fixes" them into inconsistency. This restores the layout
convention that monolithic docs usually bury or drop.

### 7. Rewrite the hub

Shrink it to the strict laws that apply to *every* task + the Domains index linking the spokes. **Keep
high-stakes always-on rules inline** (whatever the project's are — security, data-safety, irreversible
operations, "never do X") rather than only in a spoke — they must load every session — with a pointer to
the spoke for depth. Everything that's only
needed when touching a specific subsystem moves to that spoke. Target a hub a person can read in a couple
minutes.

**Size budget, measured in bytes and lines** (`wc -c`, `wc -l`): under 200 lines (Claude Code's
guidance) and under 32 KiB including any nested `AGENTS.md` on the path (Codex's default
`project_doc_max_bytes`; Codex silently drops whatever is past it). Long lines hide size, so a 110-line
hub can be 24 KB. A hub inside both limits keeps its critical rules inline; don't evict always-on rules
to hit a smaller number you made up.

**The hub is self-contained.** Write every law in the hub itself. Codex and Antigravity don't resolve
`@` imports, so a law that lives only in an imported file is invisible to them.

**Subsystem-only rules go to a spoke, reached through a Domains-index row worded as a trigger** (e.g.
"Writing a migration or edge function under `supabase/` → read `docs/architecture/database.md` first").
Never put a must-follow rule only in a nested `AGENTS.md`. Each tool loads nested files on a different
trigger: Codex and Antigravity load only the directories between the repo root and the directory the
session started in, and Claude Code loads one only when it Reads a file in that directory, not on Write.
A rule placed only there goes missing when the session starts at the root, or when the agent creates a
file without reading one first. Nested files are fine for context that is safe to miss.

### 8. Wire up each tool the team uses

A hub only pays off if every agent loads it. Wire exactly the tools step 1 named: each one in the table
gets its wiring, and a tool nobody uses gets no file. Skip this step for the "one subsystem / very small"
tier, where there's no hub. Templates are in [references/templates.md](references/templates.md).

| Tool | Loads root `AGENTS.md` natively? | Wiring |
| --- | --- | --- |
| Claude Code | Yes (v2.1.277+), **only when no `CLAUDE.md` exists** in the working dir or above | `CLAUDE.md` whose first line is `@AGENTS.md` |
| Codex CLI | Yes | none |
| Antigravity / `agy` | Yes (1.20.3+), alongside `GEMINI.md` and `.agents/rules/` | none |
| Cursor | Yes | none |
| GitHub Copilot | Assume no | `.github/copilot-instructions.md` pointer |
| Gemini CLI | No, reads `GEMINI.md` (individual plans sunset 2026-06-18 in favor of `agy`) | `GEMINI.md` with `@./AGENTS.md` |

**A `CLAUDE.md` that tells Claude to read `AGENTS.md` in prose breaks Claude Code.** The file's existence
switches off Claude Code's native `AGENTS.md` load, and the prose only asks the model to open the hub,
which it may skip. When the repo has one, replace the pointer sentence with the `@AGENTS.md` line and keep
any Claude-only content below it. The import works on every Claude Code version and under every user's
"Project instructions" setting, which can't be set per repo. When the hub *is* `CLAUDE.md` (a Claude-only
team), there is no `AGENTS.md` and this paragraph doesn't apply.

Always add the **README callout** too (a one- or two-line blockquote near the top: "Contributors and AI
agents: read `AGENTS.md` first"), because every human starts at the README.

Write the step-1 answer into the hub's "Agent tooling" line (template in the hub skeleton). These pointer
files are thin and reversible: never fold hub content into them, and if one already exists for another
purpose, add the pointer line to it instead of overwriting it.

### 9. Mirror the user's spec/plan review-loop habit into the hub, if they have one

Check the user's own global instructions (their personal `CLAUDE.md`/equivalent) for a standing rule
about adversarially reviewing design specs or implementation plans before presenting them for approval
(e.g. a named reviewer subagent run in `design`/`plan` mode until CLEARED). **Only act on this if that
rule already exists for the user** — it's a personal workflow habit to mirror across their projects, not
a default this skill imposes on someone who has no such habit.

If it exists, add a short section to the hub naming the same workflow (which subagent/mode Claude Code
uses, and what other tools do instead — a separate reviewer agent or a cold read-only pass), and point it
at a new `docs/agents/plan-review.md`. Populate that file with **this repo's own mandatory checks** —
distilled from the domain audits in steps 2–4, not generic boilerplate: the security/grants patterns,
data-semantics landmines, external consumers, and deploy-safety concerns this specific codebase actually
has. See the hub skeleton's optional review-loop section in
[references/templates.md](references/templates.md).

### 10. Add a "keep docs current" rule to the hub

So the structure doesn't rot, add a short rule near the git/workflow section: after committing/pushing,
update the matching spoke (subsystem behavior changed), the hub (a strict law / new subsystem changed),
or the status doc (feature shipped) — *if the change merits it*, with judgment, not ceremony. A new
subsystem gets a new spoke **and** a Domains-index row.

### 11. Fix only clear factual drift in status/backlog docs

If the user said leave ROADMAP/status alone, touch it only for unambiguous, verified drift (an item
marked incomplete that actually shipped). Don't restructure it. Record the messier drift in the spokes'
"Drift fixed" sections instead.

### 12. Verify and hand off

Confirm every hub→spoke link resolves, cross-links between spokes are valid filenames, each pointer file
from step 8 names the hub's actual filename, the hub meets the step-7 size budget (`wc -c`, `wc -l`), and
— if step 9 applied — `docs/agents/plan-review.md` exists and the hub links to it.

Then hand the user a **canary load check** to run in each tool from step 1, since you can only observe
your own session. Put temporary lines such as `Canary 1 of 3: PELICAN-4417` near the top, middle and end
of the hub, each with a random code word, and give them this prompt for a fresh session at the repo root:
"Without opening, reading, or searching any file, list verbatim every line in your loaded instructions
that begins with 'Canary'. If there are none, say 'none'." The last code a tool recites shows where it
truncates; "none" means it doesn't load the hub. A tool that opens a file while answering doesn't count,
so re-ask it. Remove the canaries afterward.

Don't commit unless the user asks — show the diff/summary and offer a single `docs:` commit.

## Principles

- **Write from the code, not from memory or old prose.** Cite file paths. The doc's job is to be true.
- **Verify conflicting or load-bearing claims yourself** before they ship.
- **The hub is for laws; spokes are for "how it works."** Don't duplicate; link.
- **Spokes are jump-off points** — every claim should point at where in the code it lives.
- **Be honest about the premise.** Diagnose the real problem before proposing a fix; push back on over- or under-scoping.
- **Granularity = a unit a person would open.** Group by subsystem; fold coupled features together.
- **Right-size, don't over-build.** Scale docs to the project; a tiny single-subsystem repo gets a README (+ maybe one ARCHITECTURE.md), not a forced hub + spoke tree.
- **Don't over-touch status docs**, and **don't auto-commit** — surface the work, let the user decide.
- **A hub only works if every tool the team uses loads it.** Ask which tools those are, wire each one
  (step 8), add the README callout, and prove the load with a canary check rather than assuming.
