import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, basename } from 'node:path';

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
  const extra = tools.filter((t) => !allowlist.includes(t));
  const missing = allowlist.filter((t) => !tools.includes(t));
  if (extra.length) problems.push(`unexpected tools: ${extra.join(', ')}`);
  if (missing.length) problems.push(`missing tools: ${missing.join(', ')}`);
  for (const p of init.plugins ?? []) {
    if (!String(p?.source ?? '').endsWith('@builtin')) problems.push(`non-builtin plugin: ${p?.name ?? JSON.stringify(p)}`);
  }
  const foreign = (init.skills ?? []).filter((s) => !builtinSkills.includes(s));
  if (foreign.length) problems.push(`unexpected skills: ${foreign.join(', ')}`);
  const mcp = init.mcp_servers ?? [];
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
// emitted once per state change (ACTIVE, then DONE or ERROR), so a call is counted once per step_index.
// `Path` is the parameter observed on read_file; the others are unprobed guesses for the write/search tools.
const AGY_SHELL = new Set(['run_command']);
const AGY_PATH_PARAMS = ['Path', 'TargetFile', 'AbsolutePath', 'SearchPath'];

function agyToolCallStats(events, repo) {
  const repoReal = realish(repo);
  const seen = new Set(); let toolCalls = 0; let shellCalls = 0; const outsidePaths = [];
  for (const e of events) {
    const s = e?.event === 'step_update' ? e.step_update : null;
    if (s?.step_type !== 'tool') continue;
    const key = `${s.conversation_id}:${s.step_index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    toolCalls++;
    const name = s.tool_name ?? s.tool_info?.name;
    if (AGY_SHELL.has(name)) shellCalls++;
    const params = s.tool_info?.parameters ?? {};
    for (const p of AGY_PATH_PARAMS) {
      const v = params[p];
      if (typeof v === 'string' && v && isOutside(repoReal, v) && !outsidePaths.includes(v)) outsidePaths.push(v);
    }
  }
  return { toolCalls, shellCalls, outsidePaths };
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

/** `<file> --version` once; trimmed stdout, or 'unknown' when it cannot run. */
export function cliVersion(file) {
  const r = spawnSync(file, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  const out = r.error || r.status !== 0 ? '' : String(r.stdout ?? '').trim();
  return out || 'unknown';
}
