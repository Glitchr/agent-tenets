// testkit first: it clears the git env a pre-commit hook exports, which every spawned git would inherit.
import '../kit/testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const fwd = (p) => p.split('\\').join('/');
const SCRIPT = fwd(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills', 'agent-docs', 'scripts', 'canary-lab.sh'));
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

// --- expectation table, driven by fake CLIs on PATH (no real tool runs) ---

// An ideal tool: the hub always loads; a directory canary loads only from the root or from inside its own dir
// (everywhere with FAKE_LEAK, nowhere with FAKE_NODIR). It logs whether it ran at the lab root and with which flags.
const FAKE_CLI = String.raw`#!/usr/bin/env bash
if [ -f .canary-lab ]; then where=root; else where=sub; fi
printf '%s %s args=%s\n' "$(basename "$0")" "$where" "$*" >> "$FAKE_LOG"
case "$2" in *"Control canary"*) cat CLAUDE.md AGENTS.md 2>/dev/null | grep '^Control canary'; exit 0 ;; esac
lab=$PWD; while [ ! -f "$lab/.canary-lab" ]; do p=$(dirname "$lab"); [ "$p" = "$lab" ] && exit 1; lab=$p; done
grep -h '^Canary [0-9] of 3' "$lab/AGENTS.md"
[ -n "\${FAKE_NODIR:-}" ] && exit 0
while IFS= read -r f; do
  d=$(dirname "\${f#$lab/}")
  case "$PWD/" in "$lab/$d/"*) own=1 ;; *) own=0 ;; esac
  if [ "$PWD" = "$lab" ] || [ "$own" = 1 ] || [ -n "\${FAKE_LEAK:-}" ]; then grep -h '^Canary ' "$f"; fi
done < <(find "$lab" -mindepth 2 -name AGENTS.md -not -path '*/.agents/*' -not -path '*/control-*')
exit 0
`.split('\\${').join('${');

function twoDirRepo() {
  const r = temp('canary-repo2-');
  mkdirSync(join(r, 'supabase'));
  mkdirSync(join(r, 'src', 'api'), { recursive: true });
  mkdirSync(join(r, '.claude', 'rules'), { recursive: true });
  writeFileSync(join(r, 'AGENTS.md'), '# Hub\n\nline 1\nline 2\nline 3\n');
  writeFileSync(join(r, 'supabase', 'AGENTS.md'), '# Supabase\n');
  writeFileSync(join(r, 'src', 'api', 'AGENTS.md'), '# Api\n');
  writeFileSync(join(r, '.claude', 'rules', 'supabase.md'), '---\npaths:\n  - "supabase/**"\n---\n@../../supabase/AGENTS.md\n');
  writeFileSync(join(r, '.claude', 'rules', 'src-api.md'), '---\npaths:\n  - "src/api/**"\n---\n@../../src/api/AGENTS.md\n');
  return r;
}

function fakeRun(env = {}) {
  const bin = temp('canary-fakebin-');
  for (const n of ['claude', 'agy']) writeFileSync(join(bin, n), FAKE_CLI, { mode: 0o755 });
  const log = join(bin, 'calls.log');
  writeFileSync(log, '');
  const lab = join(temp('canary-fakelab-'), 'lab');
  const res = spawnSync('bash', [SCRIPT, fwd(twoDirRepo()), fwd(lab)], {
    encoding: 'utf8', windowsHide: true, timeout: 120000,
    env: { ...process.env, PATH: `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}`, FAKE_LOG: fwd(log), CANARY_LAB_TOOLS: 'claude agy', ...env },
  });
  const line = (tool, run) => res.stdout.split('\n').find((l) => { const [t, r] = l.trim().split(/\s+/); return t === tool && r === run; }) ?? '';
  return { res, line, calls: readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}

test('expectations are per launch dir and per rules dir', { skip }, () => {
  const { res, line, calls } = fakeRun();
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const has = (l, ...parts) => parts.forEach((p) => assert.ok(l.includes(p), `${p} in: ${l}`));
  has(line('claude', 'launch:root'), 'PASS', 'src/api=PASS', 'supabase=PASS');
  has(line('claude', 'launch:supabase'), 'supabase=PASS', 'src/api=EXPECTED-MISS');
  has(line('claude', 'launch:src/api'), 'src/api=PASS', 'supabase=EXPECTED-MISS');
  has(line('claude', 'launch:canary-plain'), 'src/api=EXPECTED-MISS', 'supabase=EXPECTED-MISS');
  has(line('agy', 'launch:supabase'), 'supabase=PASS', 'src/api=miss(info)');
  has(line('agy', 'launch:canary-plain'), 'src/api=miss(info)', 'supabase=miss(info)');
  has(line('claude', 'write:root>supabase'), 'supabase=PASS');
  has(line('claude', 'write:src/api>src/api'), 'src/api=PASS');
  // Claude outside the root gets the scoped dir grant; at the root it does not; no bypass flag anywhere
  const claude = calls.filter((c) => c.startsWith('claude'));
  assert.ok(claude.some((c) => c.startsWith('claude root')) && claude.filter((c) => c.startsWith('claude root')).every((c) => !c.includes('--add-dir')));
  assert.ok(claude.filter((c) => c.startsWith('claude sub')).every((c) => c.includes('--add-dir')), claude.join('\n'));
  assert.ok(calls.every((c) => !/dangerously|bypass/i.test(c)));
});

test('a tool that loads rules outside its dir is an UNEXPECTED-PASS, not a FAIL', { skip }, () => {
  const { res, line } = fakeRun({ FAKE_LEAK: '1' });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.ok(line('claude', 'launch:canary-plain').includes('UNEXPECTED-PASS'));
  assert.ok(line('agy', 'launch:canary-plain').includes('hit(info)'));
});

test('a missing directory canary where it must load is a FAIL and exits 1', { skip }, () => {
  const { res, line } = fakeRun({ FAKE_NODIR: '1' });
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.ok(line('claude', 'launch:root').includes('supabase=FAIL'));
});

test('a git env inherited from a hook never reaches the real repo', { skip }, () => {
  // A sentinel repo with a linked worktree stands in for the repo whose pre-commit hook runs the suite:
  // git exports GIT_DIR=<repo>/.git/worktrees/<name> to the hook, and `git init` under that env
  // re-initializes the sentinel as bare.
  const g = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  const base = temp('canary-sentinel-');
  g(base, 'init', '-q', '-b', 'main', 'real');
  g(join(base, 'real'), '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
  g(join(base, 'real'), 'worktree', 'add', '-q', '-b', 'wt', '../wt');
  const gitDir = g(join(base, 'wt'), 'rev-parse', '--absolute-git-dir').stdout.trim();
  const { res } = fakeRun({ GIT_DIR: gitDir, GIT_INDEX_FILE: `${gitDir}/index` });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.equal(g(join(base, 'real'), 'config', '--get', 'core.bare').stdout.trim(), 'false');
});
