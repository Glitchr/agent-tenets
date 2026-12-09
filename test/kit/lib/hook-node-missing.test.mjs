import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { gitHookLines } from '../../../skills/agent-docs/kit/lib/generate.mjs';

const SH = process.env.PATH.split(delimiter)
  .flatMap((d) => [join(d, 'sh'), join(d, 'sh.exe')]).find((p) => existsSync(p));
const dir = mkdtempSync(join(tmpdir(), 'hook-node-'));
after(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, '.agents', 'kit'), { recursive: true });
writeFileSync(join(dir, '.agents', 'kit', 'agent-docs.mjs'), '');
const EMPTY = join(dir, 'empty'); mkdirSync(EMPTY);
const FAKE = join(dir, 'fake'); mkdirSync(FAKE);
writeFileSync(join(FAKE, 'node'), '#!/bin/sh\nexit 3\n'); // explicit \n: a CRLF "exit 3\r" makes sh exit 2
chmodSync(join(FAKE, 'node'), 0o755);
const runLine = (line, pathDir) => spawnSync(SH, ['-c', line], {
  cwd: dir, encoding: 'utf8', windowsHide: true,
  env: { PATH: pathDir, HOME: dir, ...(process.platform === 'win32' ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}) },
});

test('no node, ci none: exit 1 with the fix-it message', { skip: SH ? false : 'no sh on PATH' }, () => {
  const r = runLine(gitHookLines('lite', 'none')['pre-commit'], EMPTY);
  assert.equal(r.status, 1); assert.match(r.stderr, /install Node 22\+/);
});
test('no node, ci github: exit 0 with the CI message', { skip: SH ? false : 'no sh on PATH' }, () => {
  const r = runLine(gitHookLines('lite', 'github')['pre-commit'], EMPTY);
  assert.equal(r.status, 0); assert.match(r.stderr, /CI workflow re-runs them/);
});
test('node present: its exit code is passed on in both variants', { skip: SH ? false : 'no sh on PATH' }, () => {
  for (const ci of ['none', 'github']) assert.equal(runLine(gitHookLines('lite', ci)['pre-commit'], FAKE).status, 3);
});
