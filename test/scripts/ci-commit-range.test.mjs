import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commitRange } from '../../scripts/ci/commit-range.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/ci/commit-range.mjs', import.meta.url));
const run = (env) => spawnSync(process.execPath, [SCRIPT], { env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true });
const dir = mkdtempSync(join(tmpdir(), 'ci-range-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const A = 'a'.repeat(40), B = 'b'.repeat(40);
const pr = (base, head) => ({ pull_request: { base: { sha: base }, head: { sha: head } } });
test('pull_request: range comes from the payload', () => {
  assert.deepEqual(commitRange({ eventName: 'pull_request', event: pr(A, B) }), { base: A, head: B });
});
for (const [name, ev] of [['push', 'push'], ['workflow_dispatch', 'workflow_dispatch']]) {
  test(`${name} is refused`, () => { assert.throws(() => commitRange({ eventName: ev, event: {} }), new RegExp(ev)); });
}
test('a missing or malformed sha is refused', () => {
  assert.throws(() => commitRange({ eventName: 'pull_request', event: pr('', B) }));
  assert.throws(() => commitRange({ eventName: 'pull_request', event: pr(A, 'HEAD') }));
});
test('base equal to head is refused', () => {
  assert.throws(() => commitRange({ eventName: 'pull_request', event: pr(A, A) }), /same commit/);
});
test('CLI prints "<base> <head>" and exits 0', () => {
  const path = join(dir, 'event.json'); writeFileSync(path, JSON.stringify(pr(A, B)));
  const r = run({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: path });
  assert.equal(r.status, 0); assert.equal(r.stdout, `${A} ${B}\n`);
});
test('CLI exits 1 when GITHUB_EVENT_PATH is unset', () => {
  const r = run({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '' });
  assert.equal(r.status, 1); assert.equal(r.stdout, '');
});
test('CLI exits 1 with the reason on another event', () => {
  const path = join(dir, 'empty.json'); writeFileSync(path, '{}');
  const r = run({ GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_EVENT_PATH: path });
  assert.equal(r.status, 1); assert.match(r.stderr, /workflow_dispatch/); assert.equal(r.stdout, '');
});
