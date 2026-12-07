#!/usr/bin/env node
// Installs the kit into <repo>/.agents/kit/, then runs the installed `sync` and `check --skill`.
// Never refuses a dirty tree: it writes only .agents/kit/** and what `sync` owns.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shippedFiles } from '../kit/lib/manifest.mjs';
import { normalizeEol } from '../kit/lib/text.mjs';
import { DEFAULT_CONFIG } from '../kit/lib/config.mjs';

const SKILL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KIT = join(SKILL, 'kit');
const USAGE = 'usage: install-kit.mjs <repo> --profile lite|full [--tools claude-code,agy,codex]';
const TOOLS = ['claude-code', 'agy', 'codex'];

class UsageError extends Error {}

function parseArgs(argv) {
  const out = { repo: null, profile: null, tools: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--profile') out.profile = argv[++i];
    else if (argv[i] === '--tools') out.tools = (argv[++i] ?? '').split(',').filter(Boolean);
    else if (!argv[i].startsWith('--') && !out.repo) out.repo = resolve(argv[i]);
    else throw new UsageError(USAGE);
  }
  if (!out.repo) throw new UsageError(USAGE);
  if (out.profile && !['lite', 'full'].includes(out.profile)) throw new UsageError(USAGE);
  if (out.tools && (!out.tools.length || out.tools.some((t) => !TOOLS.includes(t)))) throw new UsageError(USAGE);
  return out;
}

const cmpVersion = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};

/** The MIGRATIONS.md sections with old < version <= new (just `new` when there is no old version). */
function migrationSteps(oldVersion, newVersion) {
  const text = normalizeEol(readFileSync(join(KIT, 'MIGRATIONS.md'), 'utf8'));
  const found = [];
  for (const part of text.split(/^## /m).slice(1)) {
    const nl = part.indexOf('\n');
    const version = part.slice(0, nl).trim();
    if (!/^\d+\.\d+\.\d+$/.test(version)) continue;
    const inRange = oldVersion ? cmpVersion(version, oldVersion) > 0 && cmpVersion(version, newVersion) <= 0
      : version === newVersion;
    if (inRange) found.push({ version, body: part.slice(nl + 1).trim() });
  }
  return found;
}

const porcelain = (cwd) => spawnSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8', windowsHide: true })
  .stdout.split('\n').filter(Boolean);

function runKit(repo, args) {
  const r = spawnSync(process.execPath, [join(repo, '.agents', 'kit', 'agent-docs.mjs'), ...args],
    { cwd: repo, encoding: 'utf8', windowsHide: true });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  return r.status ?? 1;
}

function main(argv) {
  const { repo, profile, tools } = parseArgs(argv);
  const kitDest = join(repo, '.agents', 'kit');
  const configPath = join(kitDest, 'config.json');
  const hasConfig = existsSync(configPath);
  if (!hasConfig && !profile) throw new UsageError(USAGE);

  const version = readFileSync(join(KIT, 'VERSION'), 'utf8').trim();
  const manifestPath = join(KIT, 'manifests', version);
  if (!existsSync(manifestPath)) throw new Error(`kit/manifests/${version} is missing; run scripts/release-kit.mjs`);
  const manifest = readFileSync(manifestPath, 'utf8');
  const versionPath = join(kitDest, 'VERSION');
  const oldVersion = existsSync(versionPath) ? readFileSync(versionPath, 'utf8').trim() : null;
  const before = porcelain(repo);

  // Drop files a previous release shipped and this one does not.
  const shipped = shippedFiles(KIT);
  const oldManifest = join(kitDest, 'MANIFEST');
  if (existsSync(oldManifest)) {
    for (const line of normalizeEol(readFileSync(oldManifest, 'utf8')).split('\n')) {
      const m = /^[0-9a-f]{64} {2}(.+)$/.exec(line);
      if (m && !shipped.includes(m[1])) rmSync(join(kitDest, m[1]), { force: true });
    }
  }
  for (const rel of shipped) {
    mkdirSync(dirname(join(kitDest, rel)), { recursive: true });
    copyFileSync(join(KIT, rel), join(kitDest, rel));
  }
  writeFileSync(join(kitDest, 'MANIFEST'), manifest);
  writeFileSync(versionPath, `${version}\n`);

  let config;
  if (hasConfig) {
    config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.kitVersion = version;
  } else {
    config = structuredClone(DEFAULT_CONFIG);
    config.profile = profile;
    if (tools) config.tools = tools;
  }
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
  process.stdout.write(`installed kit ${version} into ${kitDest}\n`);

  const steps = migrationSteps(oldVersion, version);
  process.stdout.write(`migration steps${oldVersion ? ` after ${oldVersion}` : ''}:\n`);
  for (const s of steps.length ? steps : [{ version, body: 'none' }]) process.stdout.write(`## ${s.version}\n${s.body}\n`);

  const syncStatus = runKit(repo, ['sync']);
  const checkStatus = syncStatus === 0 ? runKit(repo, ['check', '--skill', KIT]) : 1;
  const changed = porcelain(repo).filter((l) => !before.includes(l));
  process.stdout.write(`files changed:\n${changed.length ? changed.join('\n') : '(none)'}\n`);
  return syncStatus !== 0 ? syncStatus : checkStatus;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`install-kit: ${e.message}\n`);
  process.exitCode = 1;
}
