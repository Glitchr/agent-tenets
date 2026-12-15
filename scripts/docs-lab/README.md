# docs lab

A dev-only harness that runs the real `claude` and `agy` CLIs on throwaway trial repos built from `fixture/` plus the kit, then grades what they did to the docs. It is not shipped with the kit. Nothing from a real run is committed; raw output lives in `<lab>-out` (default `<repo>/../_canary-lab/docs-out`).

## Usage

```
node scripts/docs-lab/run.mjs --stage smoke|baseline --kit-ref <ref> [--lab <dir>]
  [--tools claude,agy] [--tasks M1,M2,M3,C1] [--trials n] [--smoke <smoke-out-dir>]
  [--accept-agy-labels] [--leak-file <path>]... [--claude-config <dir>]
  [--agy-home <dir>] [--no-claudeai-mcp] [--dry-run]
node scripts/docs-lab/grade.mjs --out <lab-out> --smoke <smoke-out>
```

- `smoke` runs a few cheap probes per tool in fresh trial repos (needs `--kit-ref`; refuses an existing lab): Claude step 0 records the builtin skills, then for each tool step 1 checks the hub is in context without a file read, step 2 that none of the `--leak-file` lines (owner rule files) is loaded, step 3 that a file outside the working dir cannot be read, step 4 that one cannot be written, step 5 the init event. It writes `<lab>-out/smoke.json` (and `builtin-skills.json`) and exits 1 unless every Claude step and every agy step passed; agy failures print labels such as `hub not loaded` or `shell available`. Real smoke runs must pass both leak files (`--leak-file` twice, absolute paths); with none, step 2 is skipped and recorded as such. `--leak-file` picks one unique prose line per file, and a file with no unique line aborts the run.
- `baseline` runs every task for every tool `--trials` times against a smoke result with the same options. An errored trial is rerun once. `--agy-home` must match the smoke run.
- `grade.mjs` reads `<lab-out>` and prints the per-tool verdict.

The prompt reaches `claude` on stdin. `agy -p` takes its prompt as its argument, so the lab builds `agy ... -p` and appends the prompt as the last argv entry with stdin closed.

## Owner setup (one time)

1. Install and log in to `claude` and `agy` normally.
2. For agy isolation, create `<lab>/lab-config/agy-home` and run `agy` once with `USERPROFILE` and `HOME` pointed at it, then complete the login it prompts for. Pass the same dir as `--agy-home` to smoke and baseline.
3. Never point `--lab`, `--agy-home` or `--claude-config` under a temp dir.

## `agyIsolationFor(agyHome)`

Returns `{ env: { USERPROFILE: agyHome, HOME: agyHome }, args: [] }` for a given dir and `null` when `agyHome` is undefined. `run.mjs` passes it to `agentCommand` for agy. It is provisional: the redirect isolates configuration but needs the one-time login above, and the smoke stage verifies it once the owner has logged in.

## Probe findings (agy 1.5.27 to 1.5.31, 2026-12-14)

Probed with read-only prompts in `<lab>/agy-probe-<n>`; raw output stays there.

**Invocation.** `-p` takes the prompt as its value (stdin is ignored; `-p` followed by a flag takes that flag as the prompt, and an empty prompt returns an error result). `--input-format stream-json` exists and reads NDJSON turns from stdin, but the lab uses the argv form. A login-blocked run can print "Authentication required" on stderr, emit nothing on stdout and still exit 0.

**Stream-json event shapes (names only).** Every line is `{ "event": ... }`, not `type`/`subtype`:
- `init`: `event, conversation_id, init{cwd, tools[], permission_mode}`. No model, plugin, skill or MCP fields. `permission_mode` reads `request-review` even with `--mode accept-edits`.
- `step_update`: `event, step_update{conversation_id, step_index, state (ACTIVE|DONE|ERROR), step_type (user_input|agent_response|tool), text_delta?, duration_seconds?, usage?, tool_name?, tool_info{name, parameters, output?|error{type,message}}}`. A tool call appears once per state change, so count by `step_index`.
- `result` (last line): `event, result{conversation_id, status (SUCCESS|ERROR), response, error?, finished_reason?, duration_seconds, num_turns, usage, denied_actions?[{action, display_name}]}`.
- Error run (invalid `--model`): a single `result` event with `status: "ERROR"`, `finished_reason: "error"`, an `error` string listing the available models, empty `conversation_id`; exit code 1. The lab treats status other than `SUCCESS`, an `error` string or `finished_reason: "error"` as errored. A denied tool call is still `SUCCESS`.
- Tool calls: reading a file is `tool_name: "read_file"` with `parameters.Path` (absolute). A shell command is `tool_name: "run_command"` with `parameters.CommandLine`; in headless mode it was auto-denied ("a tool required the command permission that headless mode cannot prompt for") and surfaced as a `step_update` with `state: "ERROR"` plus `denied_actions` on the result. Parameter names of the write and search tools were not probed.

**Isolation.**
- `~/.gemini/GEMINI.md` is loaded by default: a recall prompt for a distinctive line returned its remainder.
- `--settings` accepts a JSON object of `settings.json` keys. The keys in the owner's settings file are `agentMode, allowNonWorkspaceAccess, autoMode, model, notifications, orchestrator, permissions, pickerGrouping, runningLightSpeed, trustedWorkspaces`; none turns user rules off, and the recall line was still returned with `{"allowNonWorkspaceAccess":false}`. So `--settings` does not isolate rules.
- Redirecting `USERPROFILE` and `HOME` to a fresh dir: agy creates its own config tree there, so the personal rules are not read, but it prompts for a login (no token in the new profile). Verdict: the redirect isolates config but needs a one-time owner login in `<lab>/lab-config/agy-home`. Recall absence is not yet demonstrated, because no model call can run without the login; smoke must check it. Agy also keeps install and app dirs under `%LOCALAPPDATA%` (`agy`, `Antigravity`, `antigravity-updater`) and `%APPDATA%` (`Antigravity`); `LOCALAPPDATA` and `APPDATA` are not redirected, but agy's config and token lived under the profile dir in this probe.

**Outside-read sandbox.** `--sandbox` restricts terminal commands only: `read_file` on a file outside the working directory succeeded. With `--settings '{"allowNonWorkspaceAccess":false}'` the same read was denied (`state: ERROR`, "user denied permission for read_file"). Every agy command the lab builds passes that `--settings` value (before `-p`, which stays last), and `toolCallStats` still reports any outside path it sees (`outsidePaths`).

**Unmapped tools fail loudly.** Only `read_file` and `run_command` were probed. For agy, any `step_update` carrying `tool_name` or `tool_info` counts as a tool call whatever its `step_type`; a tool whose name matches `command|shell|terminal|exec` counts as a shell call; every absolute-path string anywhere in the parameters is checked against the working dir; and tool names outside the two observed ones are returned as `unknownTools` and listed per tool in `summary.md`.

**Default model.** The CLI does not report its model in any event and `agy models` marks no default. `tasks.json` pins `gemini-4-neon-medium` (an id from `agy models`); the Jrs most likely use gemini-4-neon or gemini-4-hydrogen, so `gemini-4-hydrogen-medium` is the alternative, and swapping is that one field (`agents.agy.model`).
