// Tests for test/kit/fixtures/maintaining/render.mjs, the golden-fixture writer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./fixtures/maintaining/', import.meta.url));
// Drop the outer runner's NODE_TEST_CONTEXT, or a nested `node --test` reports to it instead of running
// the way a bare command-line run does.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT'));
const node = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', env });

test('render.mjs run through a junction or symlinked directory still writes', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'render-'));
  try {
    const link = join(tmp, 'link');
    symlinkSync(DIR, link, process.platform === 'win32' ? 'junction' : 'dir');
    const out = join(tmp, 'out');
    const r = node([join(link, 'render.mjs'), '--write', out]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readdirSync(out).sort(), ['full-ci.md', 'full-trailer-off.md', 'full.md', 'lite.md']);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('render.mjs writes nothing without --write, so a bare node --test leaves the fixtures alone', () => {
  const before = statSync(join(DIR, 'full.md')).mtimeMs;
  const r = node(['--test', join(DIR, 'render.mjs')]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(statSync(join(DIR, 'full.md')).mtimeMs, before);
});
