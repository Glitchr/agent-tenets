import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { jobBlock } from './workflow-text.mjs';

const rel = readFileSync(fileURLToPath(new URL('../../.github/workflows/release.yml', import.meta.url)), 'utf8');

test('Release runs on pushes to main only', () => {
  assert.match(rel, /^on:\s*\n\s+push:\s*\n\s+branches:\s*\[main\]\s*$/m);
});
// The full OS and Node matrix runs on pull requests (ci.yml); main gets the tree ci tested, so Release
// re-checks it once on Linux instead of repeating the matrix.
test('Release tests once, on Ubuntu with Node 24, without a matrix', () => {
  const b = jobBlock(rel, 'test');
  assert.ok(b, 'job test missing');
  assert.doesNotMatch(b, /^\s+strategy:/m);
  assert.doesNotMatch(b, /\$\{\{\s*matrix\./);
  assert.match(b, /runs-on:\s*ubuntu-latest/);
  assert.match(b, /node-version:\s*24/);
  assert.match(b, /run:\s*npm test/);
});
test('release still waits for the test job', () => {
  const b = jobBlock(rel, 'release');
  assert.match(b, /needs:\s*test/);
  assert.match(b, /npx semantic-release/);
});
