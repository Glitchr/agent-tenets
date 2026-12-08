// Tests for config.mjs. Run: node --test "kit/lib/*.test.mjs"
import '../testkit.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, parseConfig } from '../../../skills/agent-docs/kit/lib/config.mjs';
import { ConfigError } from '../../../skills/agent-docs/kit/lib/errors.mjs';

const VERSION = readFileSync(fileURLToPath(new URL('../../../skills/agent-docs/kit/VERSION', import.meta.url)), 'utf8').trim();

function captureStderr(fn) {
  const lines = [];
  const orig = process.stderr.write;
  process.stderr.write = (s) => { lines.push(String(s)); return true; };
  try { fn(); } finally { process.stderr.write = orig; }
  return lines.join('');
}

test('parseConfig(null) equals the defaults with kitVersion from kit/VERSION', () => {
  assert.equal(DEFAULT_CONFIG.kitVersion, VERSION);
  assert.deepEqual(parseConfig(null), DEFAULT_CONFIG);
  assert.deepEqual(DEFAULT_CONFIG, {
    kitVersion: VERSION, profile: 'full', tools: ['claude-code', 'agy', 'codex'],
    budget: { maxLines: 200, maxBytes: 23900, warnBytes: 22000, codexChainBytes: 32768 },
    vendored: ['node_modules/', 'vendor/', 'dist/', '.venv/'],
    lawSections: [], lawLineMaxChars: 300, staleness: 'warn',
    referenceCheck: 'warn', referenceAllowlist: [], ci: 'none', rulesChangedTrailer: 'required',
  });
});

test('rulesChangedTrailer: "required" or "off"', () => {
  assert.equal(parseConfig('{"rulesChangedTrailer":"off"}').rulesChangedTrailer, 'off');
  for (const bad of ['true', '"on"', '""']) {
    assert.throws(() => parseConfig(`{"rulesChangedTrailer":${bad}}`), /"required" or "off"/);
  }
});

test('parseConfig returns a copy, not the shared defaults', () => {
  const c = parseConfig(null);
  c.tools.push('x'); c.budget.maxLines = 1;
  assert.deepEqual(parseConfig(null), DEFAULT_CONFIG);
});

test('a partial config overrides only what it names', () => {
  const c = parseConfig('{"profile":"lite"}');
  assert.equal(c.profile, 'lite');
  assert.deepEqual({ ...c, profile: 'full' }, DEFAULT_CONFIG);
});

test('budget merges per key', () => {
  const c = parseConfig('{"budget":{"maxLines":150}}');
  assert.deepEqual(c.budget, { ...DEFAULT_CONFIG.budget, maxLines: 150 });
});

test('an unknown profile throws ConfigError naming the key', () => {
  assert.throws(() => parseConfig('{"profile":"max"}'), (e) => e instanceof ConfigError && /profile/.test(e.message));
});

test('invalid JSON throws ConfigError with the fix text', () => {
  assert.throws(() => parseConfig('{bad'), (e) => e instanceof ConfigError
    && /fix `\.agents\/kit\/config\.json`: invalid JSON/.test(e.message));
});

test('a non-object document is rejected', () => {
  for (const t of ['[]', 'null', '3']) assert.throws(() => parseConfig(t), ConfigError);
});

test('wrong types name the offending key', () => {
  assert.throws(() => parseConfig('{"budget":{"maxBytes":"x"}}'), /budget\.maxBytes/);
  assert.throws(() => parseConfig('{"budget":5}'), /budget/);
  assert.throws(() => parseConfig('{"tools":"agy"}'), /tools/);
  assert.throws(() => parseConfig('{"vendored":[1]}'), /vendored/);
  assert.throws(() => parseConfig('{"lawLineMaxChars":"300"}'), /lawLineMaxChars/);
  assert.throws(() => parseConfig('{"staleness":"loud"}'), /staleness/);
  assert.throws(() => parseConfig('{"referenceCheck":true}'), /referenceCheck/);
});

test('unknown keys are ignored with one stderr line each', () => {
  let c;
  const err = captureStderr(() => { c = parseConfig('{"lawSection":["x"],"future":1,"profile":"lite"}'); });
  assert.equal(c.profile, 'lite');
  assert.equal(err, 'agent-docs: unknown config key lawSection\nagent-docs: unknown config key future\n');
});

test('inherited Object.prototype names are unknown keys, not config keys', () => {
  let a, b;
  const err = captureStderr(() => {
    a = parseConfig('{"constructor":1}');
    b = parseConfig('{"budget":{"toString":1}}');
  });
  assert.deepEqual(a, DEFAULT_CONFIG);
  assert.deepEqual(b, DEFAULT_CONFIG);
  assert.equal(err, 'agent-docs: unknown config key constructor\nagent-docs: unknown config key budget.toString\n');
});

test('ci: "none" by default, "github" accepted, anything else is a ConfigError naming the key', () => {
  assert.equal(parseConfig('{}').ci, 'none');
  assert.equal(parseConfig('{"ci": "github"}').ci, 'github');
  assert.throws(() => parseConfig('{"ci": "gitlab"}'), (e) => e instanceof ConfigError && /ci must be "none" or "github"/.test(e.message));
});
