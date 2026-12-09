import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lawInputCommits } from '../../../skills/agent-docs/kit/lib/commitmsg.mjs';

const sha = (c) => c.repeat(40);
// Records are NUL + sha + blank line + one path per line (git 2.45 `log --format=%x00%H --name-only`).
const log = (...records) => ['', ...records].join('\0');

test('lawInputCommits parses real git output with raw UTF-8 paths', () => {
  const text = log(
    `${sha('a')}\n\ndocs/ñ/AGENTS.md\ndocs/ü/AGENTS.md\n`,
    `${sha('b')}\n\nsrc/x\n`,
    `${sha('c')}\n\nAGENTS.md\n`,
    `${sha('d')}\n\nsrc/x\n`,
  );
  assert.deepEqual([...lawInputCommits(text)].sort(), [sha('a'), sha('c')]);
});
test('lawInputCommits counts the kit config', () => {
  assert.deepEqual([...lawInputCommits(log(`${sha('a')}\n\n.agents/kit/config.json\n`))], [sha('a')]);
});
test('lawInputCommits counts a name git still quotes', () => {
  assert.deepEqual([...lawInputCommits(log(`${sha('a')}\n\n"docs/a\\tb/AGENTS.md"\n`))], [sha('a')]);
});
test('lawInputCommits ignores look-alike paths and a record with no paths', () => {
  const text = log(
    `${sha('a')}\n\nREADME.md\nxAGENTS.md\ndocs/AGENTS.md.bak\n`,
    `${sha('b')}\n\n`,
  );
  assert.equal(lawInputCommits(text).size, 0);
});
