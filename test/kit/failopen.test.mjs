import { cleanup, makeRepo } from './testkit.mjs';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runEntry } from '../../skills/agent-docs/kit/lib/entry.mjs';
import { ConfigError, SyncError } from '../../skills/agent-docs/kit/lib/errors.mjs';

after(cleanup);

const VERSION = readFileSync(new URL('../../skills/agent-docs/kit/VERSION', import.meta.url), 'utf8').trim();
const HUB = '# Hub\n';
const CFG = '{"tools":["claude"],"profile":"standard"}\n';

// Fault injection is a preload that only tests pass (testfault.mjs never ships): no env switch reaches it.
const FAULT = { fault: true };
const nodeArgs = (env) => (env.fault ? ['--import', pathToFileURL(join(import.meta.dirname, 'testfault.mjs')).href] : []);

function cli(root, args, env = {}) {
  const r = spawnSync(process.execPath, [...nodeArgs(env), join(root, '.agents/kit/agent-docs.mjs'), ...args],
    { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function guardRun(root, payload, env = {}) {
  const r = spawnSync(process.execPath, [...nodeArgs(env), join(root, '.agents/kit/guard.mjs')],
    { cwd: root, input: payload, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const repo = (extra = {}) => makeRepo({ 'AGENTS.md': HUB, '.agents/kit/config.json': CFG, ...extra }, { kit: true });

function capture(step, fn, opts) {
  const err = [];
  const prev = process.exitCode;
  process.exitCode = undefined;
  runEntry(step, fn, { version: '9.9.9', io: { err: (s) => err.push(s), out: (s) => err.push(s) }, ...opts });
  const code = process.exitCode ?? 0;
  process.exitCode = prev;
  return { code, err };
}

test('runEntry hook: unexpected error prints the one line, exit 0', () => {
  const r = capture('check', () => { throw new Error('boom'); }, { mode: 'hook' });
  assert.equal(r.code, 0);
  assert.deepEqual(r.err, ['agent-docs 9.9.9: internal error, check skipped: boom']);
});

test('runEntry cli: unexpected error exits 1 with the message', () => {
  const r = capture('check', () => { throw new Error('boom'); }, { mode: 'cli' });
  assert.equal(r.code, 1);
  assert.match(r.err.join('\n'), /boom/);
});

test('runEntry: ConfigError and SyncError exit 1 with the fix text in cli and hook', () => {
  for (const mode of ['cli', 'hook']) {
    for (const E of [ConfigError, SyncError]) {
      const r = capture('check', () => { throw new E('fix it'); }, { mode });
      assert.equal(r.code, 1);
      assert.deepEqual(r.err, ['agent-docs: fix it']);
    }
  }
});

test('runEntry guard and silent: every error, ConfigError included, runs fallback and exits 0', () => {
  for (const mode of ['guard', 'silent']) {
    for (const E of [Error, ConfigError, SyncError]) {
      let fell = 0;
      const r = capture('x', () => { throw new E('bad'); }, { mode, fallback: () => { fell++; } });
      assert.equal(r.code, 0);
      assert.equal(fell, 1);
      assert.deepEqual(r.err, []);
    }
  }
  assert.equal(capture('x', () => { throw new Error('bad'); }, { mode: 'silent' }).code, 0);
});

test('runEntry: fn return value becomes the exit code; a throwing fallback is swallowed', () => {
  assert.equal(capture('x', () => 3, { mode: 'cli' }).code, 3);
  assert.equal(capture('x', () => { throw new Error('a'); }, { mode: 'guard', fallback: () => { throw new Error('b'); } }).code, 0);
});

test('check --hook with an injected fault: exit 0 and the version-stamped stderr line', () => {
  const r = cli(repo(), ['check', '--hook'], FAULT);
  assert.equal(r.code, 0);
  assert.match(r.err, new RegExp(`^agent-docs ${VERSION.replace(/\./g, '\\.')}: internal error, check skipped:`));
  assert.equal(r.err.trim().split('\n').length, 1);
});

test('hook step is the command name for commit-msg, stale and sync', () => {
  const root = repo();
  for (const args of [['commit-msg', 'MSG', '--hook'], ['stale', '--hook'], ['sync', '--hook']]) {
    const r = cli(root, args, FAULT);
    assert.equal(r.code, 0);
    assert.match(r.err, new RegExp(`internal error, ${args[0]} skipped:`));
  }
});

test('check without --hook with an injected fault exits 1', () => {
  assert.equal(cli(repo(), ['check'], FAULT).code, 1);
});

test('invalid config.json: check --hook exits 1 with the ConfigError fix text', () => {
  const root = repo({ '.agents/kit/config.json': '{not json' });
  const r = cli(root, ['check', '--hook']);
  assert.equal(r.code, 1);
  assert.match(r.err, /^agent-docs: /);
});

test('version-notice prints nothing and exits 0 on an injected error and a bad config', () => {
  const root = repo({ '.agents/kit/config.json': '{not json' });
  for (const env of [FAULT, {}]) {
    const r = cli(root, ['version-notice'], env);
    assert.equal(r.code, 0);
    assert.equal(r.out, '');
    assert.equal(r.err, '');
  }
});

test('AGENT_DOCS_TEST_THROW in the environment injects nothing', () => {
  const root = repo();
  const plain = cli(root, ['check', '--hook']);
  const withEnv = cli(root, ['check', '--hook'], { AGENT_DOCS_TEST_THROW: '1' });
  assert.deepEqual(withEnv, plain);
  assert.doesNotMatch(withEnv.err, /internal error|injected/);
});

const WRITE = (path) => JSON.stringify({ tool_name: 'Write', tool_input: { file_path: path, content: 'x' }, cwd: '.' });

test('guard fails open for both callers on an injected error', () => {
  const root = repo();
  const claude = guardRun(root, WRITE(join(root, 'CLAUDE.md')).replace('"cwd"', '"hook_event_name":"PreToolUse","cwd"'), FAULT);
  assert.equal(claude.code, 0);
  assert.equal(claude.out, '');
  const agy = guardRun(root, 'not json', FAULT);
  assert.equal(agy.code, 0);
  assert.equal(agy.out, '{"decision":"allow"}');
});

test('guard fails open on a bad config and on garbage stdin', () => {
  const root = repo({ '.agents/kit/config.json': '{not json' });
  assert.equal(guardRun(root, 'garbage').out, '{"decision":"allow"}');
  assert.equal(guardRun(root, 'garbage').code, 0);
});
