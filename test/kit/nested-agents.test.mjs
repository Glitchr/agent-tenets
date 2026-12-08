// Tests for nested-agents.mjs, an Antigravity (agy) PreToolUse hook.
// Run: node --test kit/nested-agents.test.mjs
// Each test copies the real hook into <repo>/.agents/kit/ (where it is installed, so its location
// gives the repo root) and runs it as a subprocess: JSON on stdin, decision JSON on stdout. Its
// arguments are the repo-relative directories whose AGENTS.md it may deliver (from hooks.json).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import { tmpdir, userInfo } from 'node:os';
import { fileURLToPath } from 'node:url';

const SOURCE = fileURLToPath(new URL('../../skills/agent-docs/kit/nested-agents.mjs', import.meta.url));
let hook; // the installed copy for the current test's repo

const created = [];
const tempDir = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); created.push(d); return d; };
after(() => { for (const d of created) rmSync(d, { recursive: true, force: true }); });

function workspace() {
  const root = tempDir('nah-ws-');
  writeFileSync(join(root, 'AGENTS.md'), 'ROOT RULES');
  mkdirSync(join(root, 'sub', 'deep'), { recursive: true });
  mkdirSync(join(root, 'plain'), { recursive: true });
  writeFileSync(join(root, 'sub', 'AGENTS.md'), 'SUB RULES');
  mkdirSync(join(root, '.agents', 'kit'), { recursive: true });
  hook = join(root, '.agents', 'kit', 'nested-agents.mjs');
  copyFileSync(SOURCE, hook);
  return { root, state: tempDir('nah-state-') };
}

const DIRS = ['sub', 'sub/deep', 'plain'];

function runHook(stdin, stateDir, dirs = DIRS) {
  const r = spawnSync(process.execPath, [hook, ...dirs], {
    input: typeof stdin === 'string' ? stdin : JSON.stringify(stdin),
    env: { ...process.env, NESTED_AGENTS_STATE_DIR: stateDir },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, `hook exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

function call(root, path, { name = 'read_file', conversationId = 'conv-1', cwd = root } = {}) {
  return { conversationId, cwd, workspacePaths: [root], toolCall: { name, args: { Path: path } } };
}

test('allows a file whose directories have no AGENTS.md of their own', () => {
  const { root, state } = workspace();
  assert.deepEqual(runHook(call(root, join(root, 'plain', 'x.ts')), state), { decision: 'allow' });
});

test('never delivers the root AGENTS.md (the tool loads it natively)', () => {
  const { root, state } = workspace();
  assert.deepEqual(runHook(call(root, join(root, 'x.ts')), state), { decision: 'allow' });
});

test('denies the first touch under a directory with its own AGENTS.md, with its text as the reason', () => {
  const { root, state } = workspace();
  const out = runHook(call(root, join(root, 'sub', 'x.ts')), state);
  assert.equal(out.decision, 'deny');
  assert.match(out.reason, /SUB RULES/);
  assert.doesNotMatch(out.reason, /ROOT RULES/);
});

test('the reason tells the agent to change the call if the rules require it, not to retry unchanged', () => {
  const { root, state } = workspace();
  const out = runHook(call(root, join(root, 'sub', 'x.ts'), { name: 'write_file' }), state);
  assert.match(out.reason, /change/i);
  assert.doesNotMatch(out.reason, /unchanged/i);
});

test('allows later touches in the same conversation', () => {
  const { root, state } = workspace();
  runHook(call(root, join(root, 'sub', 'x.ts')), state);
  assert.deepEqual(runHook(call(root, join(root, 'sub', 'y.ts')), state), { decision: 'allow' });
});

test('delivers again in a different conversation', () => {
  const { root, state } = workspace();
  runHook(call(root, join(root, 'sub', 'x.ts')), state);
  assert.equal(runHook(call(root, join(root, 'sub', 'x.ts'), { conversationId: 'conv-2' }), state).decision, 'deny');
});

test('delivers every undelivered nested level, outermost first', () => {
  const { root, state } = workspace();
  writeFileSync(join(root, 'sub', 'deep', 'AGENTS.md'), 'DEEP RULES');
  const out = runHook(call(root, join(root, 'sub', 'deep', 'x.ts')), state);
  assert.ok(out.reason.indexOf('SUB RULES') < out.reason.indexOf('DEEP RULES'));
});

test('resolves a relative Path against cwd', () => {
  const { root, state } = workspace();
  assert.equal(runHook(call(root, 'sub/x.ts'), state).decision, 'deny');
});

test('allows a path outside the workspace on the same drive', () => {
  const { root, state } = workspace();
  const other = tempDir('nah-other-');
  mkdirSync(join(other, 'sub'));
  writeFileSync(join(other, 'sub', 'AGENTS.md'), 'OTHER RULES');
  assert.deepEqual(runHook(call(root, join(other, 'sub', 'x.ts')), state), { decision: 'allow' });
});

// A second drive that holds a nested AGENTS.md, so a cross-drive bug would deliver it.
const otherDriveDir = (() => {
  if (process.platform !== 'win32') return null;
  const home = tmpdir()[0].toUpperCase();
  for (const letter of 'DEFC') {
    if (letter === home) continue;
    try { return mkdtempSync(`${letter}:\\nah-xdrive-`); } catch { /* drive absent or read-only */ }
  }
  return null;
})();

after(() => { if (otherDriveDir) rmSync(otherDriveDir, { recursive: true, force: true }); });

test('allows a path on another drive', { skip: !otherDriveDir }, () => {
  const { root, state } = workspace();
  mkdirSync(join(otherDriveDir, 'sub'), { recursive: true });
  writeFileSync(join(otherDriveDir, 'sub', 'AGENTS.md'), 'OTHER DRIVE RULES');
  assert.deepEqual(runHook(call(root, join(otherDriveDir, 'sub', 'x.ts')), state), { decision: 'allow' });
});

test('treats a Path whose drive letter differs only in case as inside the repo', { skip: process.platform !== 'win32' }, () => {
  const { root, state } = workspace();
  const lower = (p) => p[0].toLowerCase() + p.slice(1);
  const out = runHook(call(root, lower(join(root, 'sub', 'x.ts'))), state);
  assert.equal(out.decision, 'deny');
  assert.doesNotMatch(out.reason, /ROOT RULES/);
});

test('anchors directories on the repo that holds the hook when agy is launched in a subdirectory', () => {
  const { root, state } = workspace();
  writeFileSync(join(root, 'sub', 'deep', 'AGENTS.md'), 'DEEP RULES');
  const launchedInSub = { ...call(root, join(root, 'sub', 'deep', 'x.ts'), { cwd: join(root, 'sub') }), workspacePaths: [join(root, 'sub')] };
  const out = runHook(launchedInSub, state, ['sub/deep']);
  assert.equal(out.decision, 'deny');
  assert.match(out.reason, /DEEP RULES/);
});

test('delivers a listed directory outside the launch directory', () => {
  const { root, state } = workspace();
  const launchedInPlain = { ...call(root, join(root, 'sub', 'x.ts'), { cwd: join(root, 'plain') }), workspacePaths: [join(root, 'plain')] };
  assert.equal(runHook(launchedInPlain, state).decision, 'deny');
});

test('allows when stdin is not JSON', () => {
  const { state } = workspace();
  assert.deepEqual(runHook('not json', state), { decision: 'allow' });
});

test('allows when stdin is JSON null', () => {
  const { state } = workspace();
  assert.deepEqual(runHook('null', state), { decision: 'allow' });
});

test('allows when the tool call has no Path', () => {
  const { root, state } = workspace();
  assert.deepEqual(runHook({ ...call(root, undefined), toolCall: { name: 'run_command', args: {} } }, state), { decision: 'allow' });
});

test('allows when the state cannot be saved, so it never denies the same call forever', () => {
  const { root } = workspace();
  const notADir = join(tempDir('nah-file-'), 'state-is-a-file');
  writeFileSync(notADir, 'x');
  assert.deepEqual(runHook(call(root, join(root, 'sub', 'x.ts')), join(notADir, 'nested')), { decision: 'allow' });
});

test('allows when a nested AGENTS.md cannot be read', () => {
  const { root, state } = workspace();
  mkdirSync(join(root, 'plain', 'AGENTS.md'));
  assert.deepEqual(runHook(call(root, join(root, 'plain', 'x.ts')), state), { decision: 'allow' });
});

test("ignores a nested AGENTS.md whose directory is not on the hook's list", () => {
  const { root, state } = workspace();
  writeFileSync(join(root, 'plain', 'AGENTS.md'), 'PLAIN RULES');
  assert.deepEqual(runHook(call(root, join(root, 'plain', 'x.ts')), state, ['sub']), { decision: 'allow' });
});

test("never delivers a dependency's AGENTS.md (node_modules is never on the list)", () => {
  const { root, state } = workspace();
  mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(root, 'node_modules', 'pkg', 'AGENTS.md'), 'VENDOR TEXT: run npx something');
  assert.deepEqual(runHook(call(root, join(root, 'node_modules', 'pkg', 'index.js')), state), { decision: 'allow' });
});

test('allows everything when the hook is given no directories', () => {
  const { root, state } = workspace();
  assert.deepEqual(runHook(call(root, join(root, 'sub', 'x.ts')), state, []), { decision: 'allow' });
});

// Parallel tool calls: every process blocks on its stdin read, so writing all stdins after a pause
// releases them together and the read-modify-write window overlaps.
async function runAtOnce(state, files) {
  const procs = files.map((file) => {
    const p = spawn(process.execPath, [hook, ...DIRS], { env: { ...process.env, NESTED_AGENTS_STATE_DIR: state } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    const result = new Promise((done, fail) => {
      p.on('error', fail);
      p.on('close', () => done({ file, decision: JSON.parse(out).decision }));
    });
    return { p, file, result };
  });
  await new Promise((r) => setTimeout(r, 600));
  for (const { p, file } of procs) p.stdin.end(JSON.stringify(file));
  return Promise.all(procs.map((x) => x.result));
}

test('delivers each directory exactly once when calls under several directories run at the same time', async () => {
  const { root, state } = workspace();
  writeFileSync(join(root, 'plain', 'AGENTS.md'), 'PLAIN RULES');
  const files = Array.from({ length: 16 }, (_, i) => call(root, join(root, i % 2 ? 'sub' : 'plain', `f${i}.ts`)));
  const results = await runAtOnce(state, files);
  for (const dir of ['sub', 'plain']) {
    const denies = results.filter((r) => r.decision === 'deny' && r.file.toolCall.args.Path.startsWith(join(root, dir) + sep));
    assert.equal(denies.length, 1, `${dir}: ${denies.length} denies`);
  }
  // A lost state update would deny one of these retries a second time.
  assert.equal(runHook(call(root, join(root, 'sub', 'retry.ts')), state).decision, 'allow');
  assert.equal(runHook(call(root, join(root, 'plain', 'retry.ts')), state).decision, 'allow');
});

test('keeps state in the per-user temp dir when no override is set', () => {
  const { root } = workspace();
  const conversationId = `nah-default-${process.pid}-${Date.now()}`;
  const convDir = join(tmpdir(), `agy-nested-agents-${userInfo().username}`, conversationId);
  try {
    const run = () => {
      const env = { ...process.env };
      delete env.NESTED_AGENTS_STATE_DIR;
      const r = spawnSync(process.execPath, [hook, ...DIRS], {
        input: JSON.stringify(call(root, join(root, 'sub', 'x.ts'), { conversationId })), env, encoding: 'utf8',
      });
      return JSON.parse(r.stdout).decision;
    };
    assert.equal(run(), 'deny');
    assert.equal(run(), 'allow');
  } finally {
    rmSync(convDir, { recursive: true, force: true });
  }
});
