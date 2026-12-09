import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Dependabot's security PRs land on main by rebase, so their messages must pass the repo's commitlint
// config as written, with the chore prefix from .github/dependabot.yml.
const require = createRequire(import.meta.url);
const pkg = require.resolve('@commitlint/cli/package.json');
const bin = join(dirname(pkg), JSON.parse(readFileSync(pkg, 'utf8')).bin.commitlint);
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const lint = (message) => spawnSync(process.execPath, [bin], { cwd: ROOT, input: message, encoding: 'utf8', windowsHide: true });

const DEPENDABOT = [
  'chore(deps): bump lodash from 4.17.20 to 4.17.21', '',
  'Bumps [lodash](https://github.com/lodash/lodash) from 4.17.20 to 4.17.21.',
  '- [Release notes](https://github.com/lodash/lodash/releases)',
  '- [Commits](https://github.com/lodash/lodash/compare/4.17.20...4.17.21)', '',
  '---', 'updated-dependencies:', '- dependency-name: lodash', '  dependency-version: 4.17.21',
  '  dependency-type: indirect', '...', '', 'Signed-off-by: dependabot[bot] <support@github.com>', '',
].join('\n');

test('a Dependabot security-update message passes commitlint', () => { assert.equal(lint(DEPENDABOT).status, 0); });
test('the same message with a non-conventional prefix fails', () => {
  assert.notEqual(lint(DEPENDABOT.replace('chore(deps):', 'Bump')).status, 0);
});
