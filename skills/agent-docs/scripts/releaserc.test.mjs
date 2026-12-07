// The repo stays on 0.x until the kit has run on real repos (owner, 2026-12-07), so a breaking commit cuts a
// minor, whatever its type. commit-analyzer only falls back to its breaking -> major default when no custom
// rule matched, so the rules must say it. Leaving 0.x means flipping that rule to "major".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeCommits } from '@semantic-release/commit-analyzer';

const rc = JSON.parse(readFileSync(new URL('../../../.releaserc.json', import.meta.url), 'utf8'));
const [, options] = rc.plugins.find((p) => Array.isArray(p) && p[0] === '@semantic-release/commit-analyzer');
const release = (message) => analyzeCommits(options, {
  cwd: process.cwd(), commits: [{ hash: 'a'.repeat(40), message }], logger: { log() {} },
});

for (const [name, message] of [
  ['a refactor with !', 'refactor(skill)!: x'],
  ['a feat with !', 'feat(x)!: y'],
  ['a fix with a BREAKING CHANGE footer', 'fix: z\n\nBREAKING CHANGE: the thing changed'],
]) {
  test(`${name} releases a minor while on 0.x`, async () => { assert.equal(await release(message), 'minor'); });
}

test('the ordinary rules still apply', async () => {
  assert.equal(await release('feat: a'), 'minor');
  assert.equal(await release('fix: a'), 'patch');
  assert.equal(await release('docs: a'), null);
});
