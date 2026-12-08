import { test } from 'node:test';
import assert from 'node:assert/strict';
import { referenceFindings } from '../../../skills/agent-docs/kit/lib/refs.mjs';
import { parseConfig, DEFAULT_CONFIG } from '../../../skills/agent-docs/kit/lib/config.mjs';

const find = (text, { tracked = [], code = () => false, config = DEFAULT_CONFIG, rel = 'AGENTS.md' } = {}) =>
  referenceFindings({ files: { [rel]: text }, tracked, codeText: code, config });

test('URLs, home, absolute, drive and $ tokens are skipped', () => {
  const t = 'See `https://app.gohighlevel.com`, `~/Documents/x.ps1`, `/etc/x.conf`, `C:\\dev\\x.ps1`, `$HOME/a/b.txt`.\n';
  assert.deepEqual(find(t), []);
});

test('a glob passes when one tracked file matches and fails when none does', () => {
  const t = 'Tests: `supabase/tests/*.test.sql`\n';
  assert.deepEqual(find(t, { tracked: ['supabase/tests/a.test.sql'] }), []);
  const f = find(t, { tracked: ['supabase/tests/a.sql'] });
  assert.equal(f.length, 1);
  assert.equal(f[0].id, 'K5');
});

test('a missing path warns by default and errors when referenceCheck is error', () => {
  const t = 'See `src/gone.ts`.\n';
  assert.equal(find(t)[0].level, 'warn');
  assert.match(find(t)[0].message, /src\/gone\.ts/);
  assert.equal(find(t, { config: parseConfig('{"referenceCheck":"error"}') })[0].level, 'error');
});

test('tokens inside a "Drift fixed" section (and its subsections) are skipped', () => {
  const t = '# Spoke\n\n## Drift fixed vs old docs\n- `src/old.ts` is gone\n\n### Detail\n`src/older.ts`\n\n## Next\n`src/new-gone.ts`\n';
  const f = find(t);
  assert.equal(f.length, 1);
  assert.match(f[0].message, /new-gone/);
});

test('only tracked files count: an ignored file that exists on disk is a finding', () => {
  assert.equal(find('`dist/app.js`\n', { tracked: ['src/app.ts'] }).length, 1);
  assert.deepEqual(find('`src/app.ts` and `src/`\n', { tracked: ['src/app.ts'] }), []);
});

test('a call-shaped identifier passes when codeText finds it', () => {
  const t = 'Use `fn_user_can()`.\n';
  assert.deepEqual(find(t, { code: (id) => id === 'fn_user_can' }), []);
  assert.equal(find(t).length, 1);
  assert.deepEqual(find('`obj.method()`\n', { code: (id) => id === 'method' }), []);
});

test('non-path tokens, fenced code and the allowlist are not checked', () => {
  const t = '`and/or` `npm run build/x.js` `<dir>/x.md`\n```\n`src/in-fence.ts`\n```\n`gen/out.ts`\n';
  assert.deepEqual(find(t, { config: parseConfig('{"referenceAllowlist":["gen/*.ts"]}') }), []);
});

test('links resolve relative to the file; anchors and URLs are skipped', () => {
  const tracked = ['docs/architecture/a.md', 'src/a.ts'];
  const ok = '[a](../architecture/a.md#x) [s](../../src/a.ts) [u](https://x.dev/a.md) [h](#top) [m](mailto:a@b.c)\n';
  assert.deepEqual(find(ok, { tracked, rel: 'docs/agents/x.md' }), []);
  const f = find('[gone](missing.md)\n', { tracked, rel: 'docs/agents/x.md' });
  assert.equal(f.length, 1);
  assert.match(f[0].message, /missing\.md/);
});

test('an @[label](path) include resolves from the repo root', () => {
  assert.deepEqual(find('@[spec](docs/spec.md)\n', { tracked: ['docs/spec.md'] }), []);
  assert.equal(find('@[spec](docs/nope.md)\n', { tracked: ['docs/spec.md'] }).length, 1);
});
