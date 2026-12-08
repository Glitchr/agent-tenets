import '../testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, cleanup } from '../testkit.mjs';
import { misplacedKit } from '../../../skills/agent-docs/kit/lib/kitroot.mjs';

after(cleanup);

test('the kit at <toplevel>/.agents/kit is in place, from the toplevel or a subdirectory', () => {
  const root = makeRepo({ 'sub/x.txt': 'x\n' }, { kit: true });
  assert.equal(misplacedKit(join(root, '.agents', 'kit'), root), null);
  assert.equal(misplacedKit(join(root, '.agents', 'kit'), join(root, 'sub')), null);
});

test('a kit anywhere else is misplaced, with the fix text', () => {
  const root = makeRepo({ 'pkg/x.txt': 'x\n' });
  mkdirSync(join(root, 'pkg', '.agents', 'kit'), { recursive: true });
  const msg = misplacedKit(join(root, 'pkg', '.agents', 'kit'), join(root, 'pkg'));
  assert.match(msg, /not the one installed at the repo root/);
  assert.match(msg, /install-kit\.mjs/);
  const other = makeRepo({}, { kit: true });
  assert.ok(misplacedKit(join(other, '.agents', 'kit'), root), 'another repo\'s kit');
});
