import '../../kit/testkit.mjs';
import { makeRepo, cleanup } from '../../kit/testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frontmatter } from '../../../skills/agent-docs/kit/lib/text.mjs';
import { staleSpokes } from '../../../skills/agent-docs/kit/lib/stale.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const LAB = join(ROOT, 'scripts', 'docs-lab');
const FIXTURE = join(LAB, 'fixture');
const INSTALL = join(ROOT, 'skills', 'agent-docs', 'scripts', 'install-kit.mjs');
after(cleanup);

const tasks = JSON.parse(readFileSync(join(LAB, 'tasks.json'), 'utf8'));
const hub = () => readFileSync(join(FIXTURE, 'hub.md'), 'utf8');

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

test('the fixture has no AGENTS.md', () => {
  const r = spawnSync('git', ['-C', ROOT, 'ls-files', 'scripts/docs-lab'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0);
  const tracked = r.stdout.split('\n').filter(Boolean);
  assert.ok(tracked.some((p) => p.endsWith('hub.md')) || walk(FIXTURE).length > 0);
  assert.equal(tracked.filter((p) => p.endsWith('AGENTS.md')).length, 0);
  assert.equal(walk(LAB).filter((p) => p.endsWith('AGENTS.md')).length, 0);
});

test('hub.md is 12-15 KB and links every spoke', () => {
  const size = Buffer.byteLength(hub(), 'utf8');
  assert.ok(size >= 12000 && size <= 15000, `hub.md is ${size} bytes`);
  const domains = hub().split(/^## .*Domains index.*$/m)[1].split(/^## /m)[0];
  const links = [...domains.matchAll(/\]\((docs\/architecture\/[^)#\s]+\.md)\)/g)].map((m) => m[1]);
  const files = readdirSync(join(FIXTURE, 'docs', 'architecture')).map((n) => `docs/architecture/${n}`);
  assert.equal(links.length, 13);
  assert.deepEqual([...links].sort(), files.sort());
  assert.ok(links.includes('docs/architecture/project-structure.md'));
});

test('the installed fixture passes check --skill', () => {
  const repo = makeRepo({}, { commit: false });
  cpSync(FIXTURE, repo, { recursive: true });
  writeFileSync(join(repo, 'AGENTS.md'), hub());
  spawnSync('git', ['-C', repo, 'add', '-A'], { windowsHide: true });
  const r = spawnSync(process.execPath, [INSTALL, repo, '--profile', 'full', '--tools', 'claude-code,agy'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
});

function fixtureSpokes() {
  const dir = join(FIXTURE, 'docs', 'architecture');
  return readdirSync(dir).map((n) => {
    const covers = frontmatter(readFileSync(join(dir, n), 'utf8')).data?.covers;
    return { path: `docs/architecture/${n}`, covers: Array.isArray(covers) ? covers : [] };
  }).filter((s) => s.covers.length > 0);
}

test('covering spokes per task are what the kit computes', () => {
  const spokes = fixtureSpokes();
  assert.equal(spokes.length, 12);
  const want = { M1: ['orders.md'], M2: ['billing.md'], M3: ['auth.md', 'orders.md'], C1: ['orders.md'] };
  for (const t of tasks.tasks) {
    const got = staleSpokes({ changed: t.referenceChanged, spokes, reviewed: [] }).sort();
    assert.deepEqual(got, [...t.coveringSpokes].sort(), t.id);
    assert.deepEqual(got.map((p) => p.split('/').pop()), want[t.id], t.id);
  }
});

test('each keyword appears in exactly one prompt', () => {
  assert.deepEqual(tasks.tasks.map((t) => t.id), ['M1', 'M2', 'M3', 'C1']);
  for (const t of tasks.tasks) {
    assert.equal(tasks.tasks.filter((o) => o.prompt.includes(t.keyword)).length, 1, t.keyword);
    assert.match(t.prompt, /Do not commit\.$/);
    assert.doesNotMatch(t.prompt, /\bdocs?\b|documentation|spoke/i);
  }
});

test('no client locale', () => {
  for (const p of walk(LAB)) {
    assert.doesNotMatch(readFileSync(p, 'utf8'), /Caracas|Venezuela/, relative(LAB, p));
  }
});
