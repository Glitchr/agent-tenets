import './testkit.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestText } from '../../skills/agent-docs/kit/lib/manifest.mjs';

const KIT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills', 'agent-docs', 'kit');
const git = (args) => spawnSync('git', ['-C', KIT, ...args], { encoding: 'utf8', windowsHide: true });

test('kit/manifests/<VERSION> equals a fresh computation (run scripts/release-kit.mjs after a kit edit)', () => {
  const version = readFileSync(join(KIT, 'VERSION'), 'utf8').trim();
  const recorded = readFileSync(join(KIT, 'manifests', version), 'utf8');
  assert.equal(recorded, manifestText(KIT));
});

test('every manifest in the latest tag is byte-identical in HEAD', (t) => {
  const tag = git(['describe', '--tags', '--abbrev=0']);
  if (tag.status !== 0) return t.skip('no tags');
  const name = tag.stdout.trim();
  const prefix = git(['rev-parse', '--show-prefix']).stdout.trim();
  const list = git(['ls-tree', '--name-only', name, `${prefix}manifests/`]);
  if (list.status !== 0) return t.skip('tag has no manifests');
  for (const path of list.stdout.split('\n').filter(Boolean)) {
    const file = path.slice(prefix.length);
    assert.equal(readFileSync(join(KIT, file), 'utf8'), git(['show', `${name}:${path}`]).stdout, file);
  }
  assert.ok(readdirSync(join(KIT, 'manifests')).length > 0);
});
