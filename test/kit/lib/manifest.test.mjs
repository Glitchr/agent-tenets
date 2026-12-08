// Tests for manifest.mjs.
import '../testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { shippedFiles, manifestText } from '../../../skills/agent-docs/kit/lib/manifest.mjs';

const KIT = fileURLToPath(new URL('../../../skills/agent-docs/kit/', import.meta.url));
const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

test('shippedFiles excludes tests, testkit, manifests/ and MIGRATIONS.md', () => {
  const files = shippedFiles(KIT);
  assert.ok(files.includes('VERSION'));
  assert.ok(files.includes('nested-agents.mjs'));
  assert.ok(files.includes('lib/config.mjs'));
  assert.ok(!files.includes('nested-agents.test.mjs'));
  assert.ok(!files.some((f) => f.endsWith('.test.mjs')));
  assert.ok(!files.includes('testkit.mjs'));
});

test('manifestText hashes line-ending-normalized text, sorted, two-space separated', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mf-')); made.push(dir);
  mkdirSync(join(dir, 'lib')); mkdirSync(join(dir, 'manifests'));
  writeFileSync(join(dir, 'b.mjs'), 'x\r\ny\r\n');
  writeFileSync(join(dir, 'lib', 'a.mjs'), 'z');
  writeFileSync(join(dir, 'MIGRATIONS.md'), 'skip');
  writeFileSync(join(dir, 'manifests', '1.txt'), 'skip');
  writeFileSync(join(dir, 'a.test.mjs'), 'skip');
  const sha = (s) => createHash('sha256').update(s).digest('hex');
  assert.equal(manifestText(dir), `${sha('x\ny\n')}  b.mjs\n${sha('z')}  lib/a.mjs\n`);
});
