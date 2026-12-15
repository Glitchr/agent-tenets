import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { childEnv, git } from './proc.mjs';

/**
 * Unpack `skills/agent-docs` at `ref` of the repo at `repoRoot` into a new `dest`
 * (`git archive | tar -x`, no shell). Resolves with the pinned commit sha.
 */
export async function extractKit(repoRoot, ref, dest) {
  if (existsSync(dest)) throw new Error(`refusing existing kit directory: ${dest}`);
  const sha = git(repoRoot, ['rev-parse', `${ref}^{commit}`]).trim();
  mkdirSync(dest, { recursive: true });
  const opts = { windowsHide: true, env: childEnv() };
  const archive = spawn('git', ['-C', repoRoot, 'archive', '--format=tar', ref, 'skills/agent-docs'], { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
  // cwd instead of -C: Git's MSYS tar reads a Windows `C:\...` path as a remote host.
  const tar = spawn('tar', ['-x', '-f', '-'], { ...opts, cwd: dest, stdio: ['pipe', 'ignore', 'pipe'] });
  const errs = { git: '', tar: '' };
  archive.stderr.on('data', (d) => { errs.git += d; });
  tar.stderr.on('data', (d) => { errs.tar += d; });
  archive.stdout.pipe(tar.stdin);
  // tar may exit early; an EPIPE on its stdin is reported through its exit code instead.
  tar.stdin.on('error', () => {});
  const exit = (p, name) => new Promise((res, rej) => {
    p.on('error', (e) => rej(new Error(`${name}: ${e.message}`)));
    p.on('close', (code) => (code === 0 ? res() : (archive.kill(), rej(new Error(`${name} exited ${code}: ${errs[name]}`)))));
  });
  await Promise.all([exit(archive, 'git'), exit(tar, 'tar')]);
  return { sha };
}

/** Build the baseline repo at `repo` (not yet existing): fixture, lab git identity, installed kit, one commit. */
function buildRepo({ kitSrc, fixtureDir, repo }) {
  cpSync(fixtureDir, repo, { recursive: true });
  renameSync(join(repo, 'hub.md'), join(repo, 'AGENTS.md'));
  git(repo, ['init', '-q']);
  for (const [k, v] of [['user.name', 'lab'], ['user.email', 'lab@example.invalid'], ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'], ['core.filemode', 'false']]) git(repo, ['config', k, v]);
  git(repo, ['add', '-A']);
  const installer = join(kitSrc, 'skills', 'agent-docs', 'scripts', 'install-kit.mjs');
  const r = spawnSync(process.execPath, [installer, repo, '--profile', 'full', '--tools', 'claude-code,agy'],
    { cwd: repo, encoding: 'utf8', windowsHide: true, env: childEnv() });
  if (r.status !== 0) throw new Error(`install-kit failed: ${r.stderr}${r.stdout}`);
  git(repo, ['config', 'core.hooksPath', '.githooks']);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'baseline']);
}

/**
 * Build the baseline repo once at `templateDir` (exactly what `prepareTrial` produces); trials then copy
 * it with `prepareTrial({ template })` instead of reinstalling the kit each time.
 */
export function prepareTemplate({ kitSrc, fixtureDir, templateDir }) {
  if (existsSync(templateDir)) throw new Error(`refusing existing template directory: ${templateDir}`);
  mkdirSync(dirname(templateDir), { recursive: true });
  buildRepo({ kitSrc, fixtureDir, repo: templateDir });
  return templateDir;
}

/**
 * Create `<trialDir>/repo`: the fixture with `hub.md` as its `AGENTS.md`, git with the lab identity, the
 * pinned kit installed, committed as `baseline` through the kit's hooks. With `template` (from
 * `prepareTemplate`) the repo is a copy of it, `.git` included, which gives the same files and commit.
 */
export function prepareTrial({ kitSrc, fixtureDir, trialDir, template }) {
  if (existsSync(trialDir)) throw new Error(`refusing existing trial directory: ${trialDir}`);
  const repo = join(trialDir, 'repo');
  mkdirSync(trialDir, { recursive: true });
  if (template) cpSync(template, repo, { recursive: true });
  else buildRepo({ kitSrc, fixtureDir, repo });
  return { repo, baselineSha: git(repo, ['rev-parse', 'HEAD']).trim() };
}
