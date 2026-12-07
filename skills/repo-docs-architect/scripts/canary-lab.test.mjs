import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const fwd = (p) => p.split('\\').join('/');
const SCRIPT = fwd(join(dirname(fileURLToPath(import.meta.url)), 'canary-lab.sh'));
const made = [];
const temp = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

// The script needs a POSIX bash with POSIX paths (Git Bash on Windows). WSL's bash.exe would mangle C:/ paths.
const probe = spawnSync('bash', ['-c', 'echo $OSTYPE'], { encoding: 'utf8', windowsHide: true });
const skip = probe.status !== 0 || (process.platform === 'win32' && !/msys|cygwin/.test(probe.stdout))
  ? `no Git Bash on PATH (${probe.error?.message || probe.stdout.trim() || 'unusable bash'})` : false;

const run = (repo, lab) => spawnSync('bash', [SCRIPT, fwd(repo), fwd(lab)], { encoding: 'utf8', windowsHide: true, timeout: 60000 });

/** A throwaway repo with a hub and a nested AGENTS.md. Never a CLI target: every case below must refuse first. */
function repo(rules = {}) {
  const r = temp('canary-repo-');
  mkdirSync(join(r, 'supabase'));
  writeFileSync(join(r, 'AGENTS.md'), '# Hub\n\nline\n');
  writeFileSync(join(r, 'supabase', 'AGENTS.md'), '# Supabase\n');
  for (const [name, body] of Object.entries(rules)) {
    mkdirSync(join(r, '.claude', 'rules'), { recursive: true });
    writeFileSync(join(r, '.claude', 'rules', name), body);
  }
  return r;
}

test('refuses a lab root under the temp claude dir', { skip }, () => {
  const lab = join(tmpdir(), 'claude', `canary-refuse-${process.pid}`);
  const res = run(repo(), lab);
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, /temp.*claude/i);
  assert.equal(existsSync(lab), false, 'must not create the refused lab root');
});

test('refuses a non-empty lab root without the .canary-lab marker and leaves it alone', { skip }, () => {
  const lab = temp('canary-lab-');
  writeFileSync(join(lab, 'precious.txt'), 'keep');
  const res = run(repo(), lab);
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, /not created by/i);
  assert.deepEqual(readdirSync(lab), ['precious.txt']);
  assert.equal(readFileSync(join(lab, 'precious.txt'), 'utf8'), 'keep');
});

test('refuses a synthesized path that would land outside the lab root', { skip }, () => {
  const parent = temp('canary-parent-');
  const lab = join(parent, 'lab');
  const r = repo({ 'evil.md': '---\npaths:\n  - "../../escape/**"\n---\nbody\n' });
  const res = run(r, lab);
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, /outside/i);
  assert.equal(existsSync(join(parent, 'escape')), false);
  assert.equal(existsSync(join(dirname(parent), 'escape')), false);
});

test('refuses a lab root inside the repo, so the repo is never written', { skip }, () => {
  const r = repo();
  const res = run(r, join(r, 'lab'));
  assert.equal(res.status, 2, res.stderr);
  assert.equal(existsSync(join(r, 'lab')), false);
});
