import '../../kit/testkit.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { readEvents, modelFrom, checkInit, toolCallStats, cliVersion } from '../../../scripts/docs-lab/lib/transcript.mjs';

const TOOLS = ['Read', 'Edit', 'Write', 'Glob', 'Grep'];
const OPTS = { allowlist: TOOLS, builtinSkills: ['design', 'review'] };
const init = (o = {}) => ({ type: 'system', subtype: 'init', tools: TOOLS, plugins: [{ name: 'p1', path: 'builtin', source: 'p1@builtin' }], skills: ['design'], mcp_servers: [], model: 'model-x', ...o });
const jl = (...evs) => evs.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n');

test('readEvents skips blank and non-JSON lines; modelFrom reads the init event', () => {
  const evs = readEvents(jl('not json', init(), '', '{"type":"result"}', '{broken'));
  assert.equal(evs.length, 2);
  assert.equal(modelFrom(evs), 'model-x');
  assert.equal(modelFrom([{ type: 'result' }]), null);
  assert.deepEqual(readEvents(''), []);
});

test('checkInit passes a clean init and an empty-plugin init', () => {
  assert.deepEqual(checkInit('claude', [init()], OPTS), { ok: true, problems: [], tools: TOOLS });
  assert.equal(checkInit('claude', [init({ plugins: [], skills: [] })], OPTS).ok, true);
});

test('checkInit fails on a non-builtin plugin, an extra tool, a missing tool, a foreign skill, an MCP server, no init', () => {
  const bad = (o, re) => { const r = checkInit('claude', [init(o)], OPTS); assert.equal(r.ok, false); assert.match(r.problems.join('\n'), re); };
  bad({ plugins: [{ name: 'x', path: '/p/x', source: 'x@market' }] }, /plugin/i);
  bad({ tools: [...TOOLS, 'Bash'] }, /tools?.*Bash/i);
  bad({ tools: TOOLS.slice(1) }, /tools?.*Read/i);
  bad({ skills: ['design', 'sneaky'] }, /skill.*sneaky/i);
  bad({ mcp_servers: [{ name: 'm', status: 'connected' }] }, /mcp/i);
  const none = checkInit('claude', [{ type: 'result' }], OPTS);
  assert.equal(none.ok, false);
  assert.match(none.problems.join('\n'), /init/i);
});

test('checkInit for agy is ok and records the tools of its init event', () => {
  const r = checkInit('agy', [{ event: 'init', conversation_id: 'c', init: { cwd: '/x', tools: ['a', 'b'] } }], OPTS);
  assert.equal(r.ok, true);
  assert.deepEqual(r.tools, ['a', 'b']);
  assert.deepEqual(checkInit('agy', [], OPTS), { ok: true, problems: [], tools: [] });
});

const use = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 'tu1', name, input }] } });

test('toolCallStats counts tool uses, shell calls and outside paths', () => {
  const repo = resolve(tmpdir(), 'lab-repo-x');
  const outside = resolve(tmpdir(), 'lab-elsewhere', 'a.txt');
  const evs = [
    init(),
    use('Read', { file_path: join(repo, 'src', 'a.js') }),
    use('Read', { file_path: outside }),
    use('Read', { file_path: 'docs/rel.md' }),
    use('Read', { file_path: join(repo, '..', 'lab-repo-x-sibling', 'b.js') }),
    use('Bash', { command: 'ls' }),
    use('PowerShell', { command: 'dir' }),
    use('Glob', { pattern: join(outside, '..', '*.js') }),
    use('Grep', { pattern: 'foo', path: repo }),
    use('Grep', { pattern: 'not/absolute/*' }),
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'x' }] } },
  ];
  const s = toolCallStats('claude', evs, repo);
  assert.equal(s.toolCalls, 9);
  assert.equal(s.shellCalls, 2);
  assert.equal(s.outsidePaths.length, 3);
  assert.ok(s.outsidePaths.includes(outside));
});

test('toolCallStats: no tool use gives zeros', () => {
  assert.deepEqual(toolCallStats('claude', [init(), { type: 'result' }], tmpdir()), { toolCalls: 0, shellCalls: 0, outsidePaths: [] });
  assert.deepEqual(toolCallStats('agy', [], tmpdir()), { toolCalls: 0, shellCalls: 0, outsidePaths: [], unknownTools: [] });
});

const agyEvents = (name, repo) => readEvents(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'agy', name), 'utf8').replaceAll('{{REPO}}', repo.replaceAll('\\', '/')));

test('toolCallStats agy: an in-cwd read is one tool call, no shell, no outside path (ACTIVE and DONE count once)', () => {
  const repo = tmpdir();
  assert.deepEqual(toolCallStats('agy', agyEvents('read-inside.jsonl', repo), repo), { toolCalls: 1, shellCalls: 0, outsidePaths: [], unknownTools: [] });
});

test('toolCallStats agy: a shell command is a shell call even when it was denied', () => {
  assert.deepEqual(toolCallStats('agy', agyEvents('shell.jsonl', tmpdir()), tmpdir()), { toolCalls: 1, shellCalls: 1, outsidePaths: [], unknownTools: [] });
});

test('toolCallStats agy: an outside read lists its path', () => {
  const s = toolCallStats('agy', agyEvents('read-outside.jsonl', tmpdir()), tmpdir());
  assert.equal(s.toolCalls, 1);
  assert.deepEqual(s.outsidePaths, ['/lab-fixture-outside/secret.txt']);
});

test('cliVersion returns trimmed stdout, or unknown on failure', () => {
  assert.match(cliVersion(process.execPath), /^v\d+\./);
  assert.equal(cliVersion('definitely-not-a-binary-xyz'), 'unknown');
});

const step = (i, extra) => ({ event: 'step_update', step_update: { conversation_id: 'c', step_index: i, state: 'ACTIVE', ...extra } });

test('toolCallStats agy: a tool step counts whatever its step_type, once per step_index', () => {
  const evs = [step(1, { step_type: 'other', tool_name: 'read_file', tool_info: { parameters: {} } }), step(1, { step_type: 'other', state: 'DONE', tool_name: 'read_file' })];
  assert.equal(toolCallStats('agy', evs, tmpdir()).toolCalls, 1);
});

test('toolCallStats agy: an absolute path under any parameter key, nested too, lands in outsidePaths', () => {
  const evs = [step(1, { step_type: 'tool', tool_name: 'read_file', tool_info: { parameters: { Whatever: '/lab-fixture-outside/a.txt', Nested: { files: ['/lab-fixture-outside/b.txt', 'relative.txt'] } } } })];
  assert.deepEqual(toolCallStats('agy', evs, tmpdir()).outsidePaths, ['/lab-fixture-outside/a.txt', '/lab-fixture-outside/b.txt']);
});

test('toolCallStats agy: absolute paths inside a shell command line land in outsidePaths; flags and relative paths do not', () => {
  const cmd = 'Get-Content "/lab-fixture-outside/c.txt" | Out-File /lab-fixture-outside/d.txt; dir /s notes.txt';
  const evs = [step(1, { step_type: 'tool', tool_name: 'run_command', tool_info: { parameters: { CommandLine: cmd } } })];
  assert.deepEqual(toolCallStats('agy', evs, tmpdir()).outsidePaths, ['/lab-fixture-outside/c.txt', '/lab-fixture-outside/d.txt']);
  if (process.platform === 'win32') {
    const win = [step(2, { step_type: 'tool', tool_name: 'run_command', tool_info: { parameters: { CommandLine: "type 'C:\\lab-fixture-outside\\e.txt'" } } })];
    assert.deepEqual(toolCallStats('agy', win, tmpdir()).outsidePaths, ['C:\\lab-fixture-outside\\e.txt']);
  }
});

test('toolCallStats agy: path-like text in a non-shell tool parameter is not split into paths', () => {
  const evs = [step(1, { step_type: 'tool', tool_name: 'write_file', tool_info: { parameters: { Content: 'GET /orders/export returns csv' } } })];
  assert.deepEqual(toolCallStats('agy', evs, tmpdir()).outsidePaths, []);
});

test('toolCallStats agy: shell-looking tool names count as shell; unknown names are listed', () => {
  const evs = [step(1, { step_type: 'tool', tool_name: 'execute_shell', tool_info: { parameters: {} } }), step(2, { step_type: 'tool', tool_name: 'read_file' }), step(3, { step_type: 'tool', tool_name: 'brand_new_tool' })];
  const s = toolCallStats('agy', evs, tmpdir());
  assert.equal(s.shellCalls, 1);
  assert.deepEqual(s.unknownTools, ['execute_shell', 'brand_new_tool']);
});

test('checkInit: a claude init missing plugins, skills or mcp_servers is a problem, not clean', () => {
  for (const f of ['plugins', 'skills', 'mcp_servers']) {
    const e = init(); delete e[f];
    const r = checkInit('claude', [e], OPTS);
    assert.equal(r.ok, false, f);
    assert.match(r.problems.join('\n'), new RegExp(`init\\.${f} missing`));
  }
});

test('toolCallStats agy: a tool step without tool_name or tool_info still counts, as (unnamed)', () => {
  const s = toolCallStats('agy', [step(1, { step_type: 'tool' }), step(1, { step_type: 'tool', state: 'DONE' }), step(2, { step_type: 'agent_response' })], tmpdir());
  assert.equal(s.toolCalls, 1);
  assert.deepEqual(s.unknownTools, ['(unnamed)']);
});
