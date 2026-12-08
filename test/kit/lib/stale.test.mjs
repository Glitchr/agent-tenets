import '../testkit.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staleSpokes } from '../../../skills/agent-docs/kit/lib/stale.mjs';

const spokes = [
  { path: 'docs/architecture/db.md', covers: ['supabase/**'] },
  { path: 'docs/architecture/ui.md', covers: ['src/**/*.tsx'] },
];

test('a spoke whose covers glob matches a changed path is stale', () => {
  assert.deepEqual(staleSpokes({ changed: ['supabase/x.sql'], spokes, reviewed: [] }), ['docs/architecture/db.md']);
});

test('a spoke that changed in the range is not stale', () => {
  const changed = ['supabase/x.sql', 'docs/architecture/db.md'];
  assert.deepEqual(staleSpokes({ changed, spokes, reviewed: [] }), []);
});

test('a Docs-Reviewed trailer clears the spoke', () => {
  const r = staleSpokes({ changed: ['supabase/x.sql'], spokes, reviewed: ['docs/architecture/db.md'] });
  assert.deepEqual(r, []);
});

test('no matching change means nothing is stale', () => {
  assert.deepEqual(staleSpokes({ changed: ['README.md'], spokes, reviewed: [] }), []);
});
