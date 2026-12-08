import { test } from 'node:test';
import assert from 'node:assert/strict';
import { budgetFindings, expandIncludes } from '../../../skills/agent-docs/kit/lib/budget.mjs';
import { DEFAULT_CONFIG } from '../../../skills/agent-docs/kit/lib/config.mjs';
import { bytes, lines } from '../../../skills/agent-docs/kit/lib/text.mjs';

const cfg = (tools) => ({ ...structuredClone(DEFAULT_CONFIG), tools });
const sized = (n) => 'x'.repeat(n - 1) + '\n';
const none = () => null;
const run = (hubText, tools, extra = {}) =>
  budgetFindings({ hubText, readRel: none, dirChains: [], config: cfg(tools), ...extra });

test('text.bytes counts UTF-8 and text.lines counts a final unterminated line', () => {
  assert.equal(bytes('é'), 2);
  assert.equal(lines('a\nb\n'), 2);
  assert.equal(lines('a\nb'), 2);
  assert.equal(lines(''), 0);
});

test('agy: 23,901 bytes is a K1 error', () => {
  const f = run(sized(23901), ['agy']);
  assert.equal(f.length, 1);
  assert.equal(f[0].id, 'K1');
  assert.equal(f[0].level, 'error');
  assert.ok(f[0].fix.length > 0);
});

test('agy: exactly 23,900 bytes is warn only', () => {
  const f = run(sized(23900), ['agy']);
  assert.deepEqual(f.map((x) => [x.id, x.level]), [['K1', 'warn']]);
});

test('agy: 22,500 bytes warns', () => {
  assert.deepEqual(run(sized(22500), ['agy']).map((x) => x.level), ['warn']);
});

test('agy: 21,999 bytes is clean', () => {
  assert.deepEqual(run(sized(21999), ['agy']), []);
});

test('no agy: 23,901 bytes gives no byte finding', () => {
  assert.deepEqual(run(sized(23901), ['claude-code']), []);
});

test('lines: 200 is an error, 199 is not', () => {
  const l = (n) => 'a\n'.repeat(n);
  const f = run(l(200), ['claude-code']);
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'error');
  assert.deepEqual(run(l(199), ['claude-code']), []);
});

test('lines: the 200-line cap applies only with claude-code in tools', () => {
  const hub = 'a\n'.repeat(200);
  for (const tools of [['agy'], ['codex'], []]) assert.deepEqual(run(hub, tools), [], tools.join(','));
  for (const tools of [['claude-code'], ['codex', 'claude-code']]) {
    const f = run(hub, tools);
    assert.equal(f.length, 1, tools.join(','));
    assert.match(f[0].message, /200 lines/);
  }
});

test('include expansion counts toward the agy budget', () => {
  const hub = 'a'.repeat(20000 - 18) + '\n@[x](docs/big.md)\n';
  const read = (rel) => (rel === 'docs/big.md' ? 'b'.repeat(4000) : null);
  const f = budgetFindings({ hubText: hub, readRel: read, dirChains: [], config: cfg(['agy']) });
  assert.equal(f[0].level, 'error');
  assert.equal(f[0].id, 'K1');
});

test('expandIncludes inlines @[label](path) once, leaves plain @path and missing targets', () => {
  const read = (rel) => (rel === 'a.md' ? 'AAA @[x](a.md)' : null);
  assert.equal(expandIncludes('p @[l](a.md) q', read), 'p AAA @[x](a.md) q');
  assert.equal(expandIncludes('see @a.md', read), 'see @a.md');
  assert.equal(expandIncludes('@[l](gone.md)', read), '@[l](gone.md)');
});

test('codex: a chain at 32,768 bytes errors and names the directory', () => {
  const hub = sized(20000);
  const dirChains = [{ dir: 'supabase/', texts: [sized(32768 - 20000)] }];
  const f = budgetFindings({ hubText: hub, readRel: none, dirChains, config: cfg(['codex']) });
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'error');
  assert.match(f[0].message, /supabase\//);
  const ok = [{ dir: 'supabase/', texts: [sized(32767 - 20000)] }];
  assert.deepEqual(budgetFindings({ hubText: hub, readRel: none, dirChains: ok, config: cfg(['codex']) }), []);
});

test('codex chain is ignored without codex in tools', () => {
  const dirChains = [{ dir: 'supabase/', texts: [sized(40000)] }];
  assert.deepEqual(run('a\n', ['claude-code'], { dirChains }), []);
});

test('codex: the hub alone is measured, with no directory rules at all', () => {
  const f = run(sized(32768), ['claude-code', 'codex']);
  assert.equal(f.length, 1);
  assert.equal(f[0].id, 'K1');
  assert.equal(f[0].level, 'error');
  assert.match(f[0].message, /repo root/);
  assert.deepEqual(run(sized(32767), ['claude-code', 'codex']), []);
  assert.deepEqual(run(sized(32768), ['claude-code']), []);
});
