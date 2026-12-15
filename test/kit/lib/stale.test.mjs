import '../testkit.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staleSpokes, reviewedSpokes } from '../../../skills/agent-docs/kit/lib/stale.mjs';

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

test('a cleared path is not stale', () => {
  const r = staleSpokes({ changed: ['supabase/x.sql'], spokes, reviewed: ['docs/architecture/db.md'] });
  assert.deepEqual(r, []);
});

test('no matching change means nothing is stale', () => {
  assert.deepEqual(staleSpokes({ changed: ['README.md'], spokes, reviewed: [] }), []);
});

const P = ['docs/architecture/db.md', 'docs/architecture/ui.md'];
test('a trailer with a path and a reason clears the spoke', () => {
  assert.deepEqual(reviewedSpokes(['docs/architecture/db.md no schema change'], P),
    { cleared: ['docs/architecture/db.md'], noReason: [] });
});
test('colon and comma separators work', () => {
  assert.deepEqual(reviewedSpokes(['docs/architecture/db.md: renamed only', 'docs/architecture/ui.md, css only'], P).cleared,
    ['docs/architecture/db.md', 'docs/architecture/ui.md']);
});
test('a bare path or a path with only separators clears nothing', () => {
  assert.deepEqual(reviewedSpokes(['docs/architecture/db.md', 'docs/architecture/ui.md :  '], P),
    { cleared: [], noReason: ['docs/architecture/db.md', 'docs/architecture/ui.md'] });
});
test('the longest known spoke path wins', () => {
  assert.deepEqual(reviewedSpokes(['docs/a b.md fine'], ['docs/a', 'docs/a b.md']).cleared, ['docs/a b.md']);
});
test('a value that names no known spoke is ignored', () => {
  assert.deepEqual(reviewedSpokes(['docs/other.md reason'], P), { cleared: [], noReason: [] });
});
test('a cleared spoke is never also reported as noReason', () => {
  assert.deepEqual(reviewedSpokes(['docs/architecture/db.md', 'docs/architecture/db.md ok'], P),
    { cleared: ['docs/architecture/db.md'], noReason: [] });
});

test('a list of spoke paths without reasons clears neither', () => {
  assert.deepEqual(reviewedSpokes(['docs/architecture/db.md, docs/architecture/ui.md'], P),
    { cleared: [], noReason: ['docs/architecture/db.md', 'docs/architecture/ui.md'] });
});
test('a punctuation-only reason clears nothing', () => {
  assert.deepEqual(reviewedSpokes(['docs/architecture/db.md -', 'docs/architecture/ui.md: .'], P),
    { cleared: [], noReason: ['docs/architecture/db.md', 'docs/architecture/ui.md'] });
});
