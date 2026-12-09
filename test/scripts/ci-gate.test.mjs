import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gateFailures } from '../../scripts/ci/gate.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/ci/gate.mjs', import.meta.url));
const run = (env) => spawnSync(process.execPath, [SCRIPT], { env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true });

test('all success passes', () => {
  assert.deepEqual(gateFailures({ test: { result: 'success' }, hooks: { result: 'success' } }), []);
});
for (const r of ['failure', 'cancelled', 'skipped']) {
  test(`a ${r} need fails the gate`, () => {
    assert.deepEqual(gateFailures({ test: { result: 'success' }, hooks: { result: r } }), ['hooks']);
  });
}
test('empty needs fail the gate', () => { assert.deepEqual(gateFailures({}), ['(no needs)']); });
test('CLI exits 0 when every need succeeded', () => {
  assert.equal(run({ NEEDS: JSON.stringify({ test: { result: 'success' }, hooks: { result: 'success' } }) }).status, 0);
});
test('CLI exits 1 and names the failed need', () => {
  const r = run({ NEEDS: JSON.stringify({ test: { result: 'success' }, hooks: { result: 'failure' } }) });
  assert.equal(r.status, 1); assert.match(r.stdout + r.stderr, /hooks/);
});
test('CLI exits 1 on unparseable NEEDS', () => { assert.equal(run({ NEEDS: '{' }).status, 1); });
