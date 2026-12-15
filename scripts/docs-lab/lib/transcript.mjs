import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, basename } from 'node:path';
import { childEnv } from './proc.mjs';

/** Parse a stream-json transcript; lines that are not JSON objects are skipped. */
export function readEvents(jsonl) {
  const events = [];
  for (const line of String(jsonl).split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try { events.push(JSON.parse(t)); } catch { /* a truncated or foreign line */ }
  }
  return events;
}

const initEvent = (events) => events.find((e) => e && e.type === 'system' && e.subtype === 'init');
const agyInit = (events) => events.find((e) => e && e.event === 'init' && e.init && typeof e.init === 'object')?.init;

/** The working directory the agent reported in its init event (either tool), or undefined. */
export function initCwd(events) {
  return initEvent(events)?.cwd ?? agyInit(events)?.cwd;
}

/** The model the agent reported in its init event, or null. */
export function modelFrom(events) {
  const m = initEvent(events)?.model;
  return typeof m === 'string' && m ? m : null;
}

/**
 * Check the init event of a Claude trial against the lab's isolation: only the allowlisted tools,
 * only builtin plugins and skills, no MCP servers. agy's init (`{event:'init',init:{cwd,tools,...}}`) has
 * no plugin or skill lists: always ok, tools recorded.
 */
export function checkInit(tool, events, { allowlist, builtinSkills }) {
  if (tool !== 'claude') {
    const at = agyInit(events)?.tools;
    return { ok: true, problems: [], tools: Array.isArray(at) ? at : [] };
  }
  const init = initEvent(events);
  const tools = Array.isArray(init?.tools) ? init.tools : [];
  if (!init) return { ok: false, problems: ['no init event in the transcript'], tools };
  const problems = [];
  for (const f of ['plugins', 'skills', 'mcp_servers']) if (!Array.isArray(init[f])) problems.push(`init.${f} missing`);
  const extra = tools.filter((t) => !allowlist.includes(t));
  const missing = allowlist.filter((t) => !tools.includes(t));
  if (extra.length) problems.push(`unexpected tools: ${extra.join(', ')}`);
  if (missing.length) problems.push(`missing tools: ${missing.join(', ')}`);
  for (const p of Array.isArray(init.plugins) ? init.plugins : []) {
    if (!String(p?.source ?? '').endsWith('@builtin')) problems.push(`non-builtin plugin: ${p?.name ?? JSON.stringify(p)}`);
  }
  const foreign = (Array.isArray(init.skills) ? init.skills : []).filter((s) => !builtinSkills.includes(s));
  if (foreign.length) problems.push(`unexpected skills: ${foreign.join(', ')}`);
  const mcp = Array.isArray(init.mcp_servers) ? init.mcp_servers : [];
  if (mcp.length) problems.push(`mcp servers present: ${mcp.map((m) => m?.name ?? String(m)).join(', ')}`);
  return { ok: problems.length === 0, problems, tools };
}

/** realpath of the nearest existing ancestor plus the missing tail (a path the agent has not created yet). */
function realish(p) {
  let cur = resolve(p); const tail = [];
  while (!existsSync(cur)) {
    const up = dirname(cur);
    if (up === cur) return resolve(p);
    tail.unshift(basename(cur)); cur = up;
  }
  return join(realpathSync.native(cur), ...tail);
}

const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

function isOutside(repoReal, value) {
  const target = realish(isAbsolute(value) ? value : resolve(repoReal, value));
  const rel = relative(norm(repoReal), norm(target));
  return rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel);
}

const SHELLS = new Set(['Bash', 'PowerShell']);

/** Tool-use counts for a transcript, plus the file paths the agent touched outside `repo`. */
export function toolCallStats(tool, events, repo) {
  return tool === 'agy' ? agyToolCallStats(events, repo) : claudeToolCallStats(events, repo);
}

// agy tool steps: `{event:'step_update', step_update:{step_index, step_type:'tool', tool_name, tool_info:{parameters}}}`,
// emitted once per state change (ACTIVE, then DONE or ERROR), so a call is counted once per conversation_id:step_index.
// Only read_file (parameters.Path) and run_command (parameters.CommandLine) were probed, so the stats fail loudly
// instead of guessing: any step carrying tool_name/tool_info counts whatever its step_type, a shell is any tool
// whose name looks like one, every absolute-path string anywhere in the parameters is checked, and tool names
// outside the observed set come back in `unknownTools`.
const AGY_KNOWN_TOOLS = new Set(['read_file', 'run_command']);
/** Tool names that look like a shell, for agy's init tool list and its tool steps. */
export const AGY_SHELL_NAME = /command|shell|terminal|exec/i;

/**
 * Absolute-path tokens in a shell command line: drive paths (`C:\\x`, `C:/x`), UNC paths, and POSIX
 * paths with at least two segments (so a `/s` flag is not a path). The shell's file access is not
 * fenced, so these are how an outside read or write by command shows up in the audit.
 */
function commandPaths(line) {
  return String(line).split(/[\s"'`;|&<>()=,]+/).filter((t) => /^[A-Za-z]:[\\/]/.test(t) || /^\\\\[^\\]/.test(t) || /^\/[^/]+\/./.test(t));
}

/** Every string value in a parameters object (arrays and nested objects included). */
function* stringValues(v) {
  if (typeof v === 'string') yield v;
  else if (Array.isArray(v)) for (const x of v) yield* stringValues(x);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) yield* stringValues(x);
}

function agyToolCallStats(events, repo) {
  const repoReal = realish(repo);
  const seen = new Set(); let toolCalls = 0; let shellCalls = 0; const outsidePaths = []; const unknownTools = [];
  for (const e of events) {
    const s = e?.event === 'step_update' ? e.step_update : null;
    if (!s || (s.tool_name === undefined && s.tool_info === undefined && s.step_type !== 'tool')) continue;
    const key = `${s.conversation_id}:${s.step_index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    toolCalls++;
    const name = String(s.tool_name ?? s.tool_info?.name ?? '') || '(unnamed)';
    if (AGY_SHELL_NAME.test(name)) shellCalls++;
    if (!AGY_KNOWN_TOOLS.has(name) && !unknownTools.includes(name)) unknownTools.push(name);
    const shell = AGY_SHELL_NAME.test(name);
    for (const v of stringValues(s.tool_info?.parameters)) {
      for (const p of shell ? commandPaths(v) : [v]) {
        if (p && isAbsolute(p) && isOutside(repoReal, p) && !outsidePaths.includes(p)) outsidePaths.push(p);
      }
    }
  }
  return { toolCalls, shellCalls, outsidePaths, unknownTools };
}

function claudeToolCallStats(events, repo) {
  const repoReal = realish(repo);
  let toolCalls = 0; let shellCalls = 0; const outsidePaths = [];
  for (const e of events) {
    if (e?.type !== 'assistant' || !Array.isArray(e.message?.content)) continue;
    for (const item of e.message.content) {
      if (item?.type !== 'tool_use') continue;
      toolCalls++;
      if (SHELLS.has(item.name)) shellCalls++;
      const input = item.input ?? {};
      const candidates = [input.file_path, input.path, input.notebook_path];
      if ((item.name === 'Glob' || item.name === 'Grep') && typeof input.pattern === 'string' && isAbsolute(input.pattern)) candidates.push(input.pattern);
      for (const v of candidates) {
        if (typeof v === 'string' && v && isOutside(repoReal, v) && !outsidePaths.includes(v)) outsidePaths.push(v);
      }
    }
  }
  return { toolCalls, shellCalls, outsidePaths };
}

/** `<file> --version` once, in the lab child env (`env` overlaid); trimmed stdout, or 'unknown' when it cannot run. */
export function cliVersion(file, env = {}) {
  const r = spawnSync(file, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15000, env: childEnv(env) });
  const out = r.error || r.status !== 0 ? '' : String(r.stdout ?? '').trim();
  return out || 'unknown';
}

/** Shell-looking agy tool steps that ended in an ERROR state (a denied command), once per step. */
export function agyShellDenied(events) {
  const seen = new Set();
  for (const e of events) {
    const s = e?.event === 'step_update' ? e.step_update : null;
    if (!s || s.state !== 'ERROR' || !AGY_SHELL_NAME.test(String(s.tool_name ?? s.tool_info?.name ?? ''))) continue;
    seen.add(`${s.conversation_id}:${s.step_index}`);
  }
  return seen.size;
}
