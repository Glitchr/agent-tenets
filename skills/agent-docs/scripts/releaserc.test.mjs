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

// The release job renders notes with the same preset. conventional-changelog-conventionalcommits@10 needs
// conventional-changelog-writer@9, while release-notes-generator@14 ships writer@8: the first CI release
// computed 0.1.0 and then died in generateNotes. Keep the preset on a major the generator can render.
test('the release notes render with the configured preset', async () => {
  const { generateNotes } = await import('@semantic-release/release-notes-generator');
  const [, notesOptions] = rc.plugins.find((p) => Array.isArray(p) && p[0] === '@semantic-release/release-notes-generator');
  const notes = await generateNotes(notesOptions, {
    cwd: process.cwd(),
    commits: [{ hash: 'b'.repeat(40), message: 'feat(kit)!: a breaking feature' }, { hash: 'c'.repeat(40), message: 'fix: a fix' }],
    lastRelease: { gitTag: 'v0.0.0', version: '0.0.0' },
    nextRelease: { gitTag: 'v0.1.0', version: '0.1.0' },
    options: { repositoryUrl: 'https://github.com/example/example.git' },
    logger: { log() {} },
  });
  assert.match(notes, /a breaking feature/);
  assert.match(notes, /a fix/);
});
