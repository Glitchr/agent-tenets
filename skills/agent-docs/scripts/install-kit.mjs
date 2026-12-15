#!/usr/bin/env node
// Installs the kit into <repo>/.agents/kit/, then runs the installed `sync` and `check --skill`.
// Never refuses a dirty tree: it writes only .agents/kit/** and what `sync` owns.
import { readFileSync, existsSync, statSync, lstatSync, readlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shippedFiles } from '../kit/lib/manifest.mjs';
import { normalizeEol } from '../kit/lib/text.mjs';
import { DEFAULT_CONFIG } from '../kit/lib/config.mjs';
import { ConfigError } from '../kit/lib/errors.mjs';
import { writeText, remove } from '../kit/lib/fsio.mjs';
import { repoRoot } from '../kit/lib/git.mjs';
import { samePath } from '../kit/lib/kitroot.mjs';

const SKILL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KIT = join(SKILL, 'kit');
const USAGE = 'usage: install-kit.mjs <repo> --profile lite|full [--tools claude-code,agy,codex] [--staleness warn|strict]';
const TOOLS = ['claude-code', 'agy', 'codex'];

class UsageError extends Error {}

function parseArgs(argv) {
  const out = { repo: null, profile: null, tools: null, staleness: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--profile') out.profile = argv[++i];
    else if (argv[i] === '--tools') out.tools = (argv[++i] ?? '').split(',').filter(Boolean);
    else if (argv[i] === '--staleness') out.staleness = argv[++i] ?? '';
    else if (!argv[i].startsWith('--') && !out.repo) out.repo = resolve(argv[i]);
    else throw new UsageError(USAGE);
  }
  if (!out.repo) throw new UsageError(USAGE);
  if (out.profile && !['lite', 'full'].includes(out.profile)) throw new UsageError(USAGE);
  if (out.tools && (!out.tools.length || out.tools.some((t) => !TOOLS.includes(t)))) throw new UsageError(USAGE);
  if (out.staleness !== null && !['warn', 'strict'].includes(out.staleness)) throw new UsageError(USAGE);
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

const SHIPPED_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const KIT_REL = '.agents/kit';

/** Stale-file candidates: the skill's own manifest for the old version, else the repo MANIFEST, validated. */
function staleCandidates(repoManifestPath, oldVersion) {
  const trusted = oldVersion ? join(KIT, 'manifests', oldVersion) : null;
  const fromSkill = trusted && existsSync(trusted);
  if (!fromSkill && !existsSync(repoManifestPath)) return [];
  const text = normalizeEol(readFileSync(fromSkill ? trusted : repoManifestPath, 'utf8'));
  const out = [];
  for (const line of text.split('\n')) {
    const m = /^[0-9a-f]{64} {2}(.+)$/.exec(line);
    if (!m) continue;
    const p = m[1];
    const safe = SHIPPED_PATH.test(p) && !p.split('/').some((seg) => seg === '.' || seg === '..')
      && resolve('/k', p).startsWith(resolve('/k') + sep);
    if (safe) out.push(p);
    else process.stderr.write(`install-kit: ignoring unsafe MANIFEST entry "${p}"\n`);
  }
  return out;
}

/** A symlink hashes its target text, a regular file its bytes, a missing path is 'deleted'; any other type (a directory) has no content. */
function fingerprint(abs) {
  let st;
  try { st = lstatSync(abs); } catch { return 'deleted'; }
  const hash = (data) => createHash('sha256').update(data).digest('hex');
  if (st.isSymbolicLink()) return `link:${hash(readlinkSync(abs))}`;
  return st.isFile() ? hash(readFileSync(abs)) : 'other';
}

/** Path -> content hash for every modified, deleted or untracked file (untracked files listed one by one). */
function snapshot(cwd) {
  const r = spawnSync('git', ['ls-files', '-m', '-d', '-o', '--exclude-standard', '-z'],
    { cwd, encoding: 'utf8', windowsHide: true });
  const out = new Map();
  for (const p of r.stdout.split('\0').filter(Boolean)) {
    out.set(p, fingerprint(join(cwd, p)));
  }
  return out;
}

function runKit(repo, args) {
  const r = spawnSync(process.execPath, [join(repo, '.agents', 'kit', 'agent-docs.mjs'), ...args],
    { cwd: repo, encoding: 'utf8', windowsHide: true });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  return r.status ?? 1;
}

/** The kit resolves everything from the git toplevel, so it may only be installed at one. */
function assertToplevel(repo) {
  let top;
  try { top = repoRoot(repo); } catch {
    throw new ConfigError(`${repo} is not a git repository; run \`git init\` there, or pass the repo's top directory`);
  }
  if (!samePath(top, repo)) {
    throw new ConfigError(`${repo} is not the top of its git repository (${top}): the kit would install here, but \`sync\` would write to ${top} with the default config. `
      + `Run \`install-kit.mjs ${top} --profile lite|full\` instead`);
  }
}

function main(argv) {
  const { repo, profile, tools, staleness } = parseArgs(argv);
  assertToplevel(repo);
  const kitDest = join(repo, '.agents', 'kit');
  const configPath = join(kitDest, 'config.json');
  const hasConfig = existsSync(configPath);
  if (!hasConfig && !profile) throw new UsageError(USAGE);
  if (!hasConfig && staleness && profile !== 'full') throw new UsageError(`${USAGE}\n--staleness needs --profile full`);

  // Read and validate everything before the first write.
  let existingConfig = null;
  if (hasConfig) {
    try { existingConfig = JSON.parse(readFileSync(configPath, 'utf8')); } catch (e) {
      throw new ConfigError(`fix \`${KIT_REL}/config.json\`: invalid JSON (${e.message})`);
    }
    if (existingConfig === null || typeof existingConfig !== 'object' || Array.isArray(existingConfig)) {
      throw new ConfigError(`fix \`${KIT_REL}/config.json\`: the file must hold a JSON object`);
    }
  }
  const version = readFileSync(join(KIT, 'VERSION'), 'utf8').trim();
  const manifestPath = join(KIT, 'manifests', version);
  if (!existsSync(manifestPath)) throw new Error(`kit/manifests/${version} is missing; run scripts/release-kit.mjs`);
  const manifest = readFileSync(manifestPath, 'utf8');
  const versionPath = join(kitDest, 'VERSION');
  const rawOld = existsSync(versionPath) ? readFileSync(versionPath, 'utf8').trim() : null;
  const oldVersion = rawOld && /^\d+\.\d+\.\d+$/.test(rawOld) ? rawOld : null;
  const before = snapshot(repo);

  // Every write and delete goes through fsio, which refuses symlinks and paths that leave the repo.
  const shipped = shippedFiles(KIT);
  for (const p of staleCandidates(join(kitDest, 'MANIFEST'), oldVersion)) {
    if (!shipped.includes(p)) remove(repo, `${KIT_REL}/${p}`);
  }
  for (const rel of shipped) {
    const mode = statSync(join(KIT, rel)).mode & 0o777;
    writeText(repo, `${KIT_REL}/${rel}`, readFileSync(join(KIT, rel), 'utf8'), { mode });
  }
  writeText(repo, `${KIT_REL}/MANIFEST`, manifest);
  writeText(repo, `${KIT_REL}/VERSION`, `${version}
`);

  let config;
  if (existingConfig) {
    config = existingConfig;
    config.kitVersion = version;
  } else {
    config = structuredClone(DEFAULT_CONFIG);
    config.profile = profile;
    if (tools) config.tools = tools;
    if (staleness) config.staleness = staleness;
  }
  writeText(repo, `${KIT_REL}/config.json`, `${JSON.stringify(config, null, 2)}
`);
  if (existingConfig && staleness) process.stdout.write('--staleness ignored: config.json exists; edit staleness there\n');
  process.stdout.write(`installed kit ${version} into ${kitDest}
`);

  const steps = migrationSteps(oldVersion, version);
  process.stdout.write(`migration steps${oldVersion ? ` after ${oldVersion}` : ''}:\n`);
  for (const s of steps.length ? steps : [{ version, body: 'none' }]) process.stdout.write(`## ${s.version}\n${s.body}\n`);

  const syncStatus = runKit(repo, ['sync']);
  const checkStatus = syncStatus === 0 ? runKit(repo, ['check', '--skill', KIT]) : 1;
  const after = snapshot(repo);
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((p) => before.get(p) !== after.get(p)).sort();
  process.stdout.write(`files changed:\n${changed.length ? changed.join('\n') : '(none)'}\n`);
  return syncStatus !== 0 ? syncStatus : checkStatus;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`install-kit: ${e.message}\n`);
  process.exitCode = 1;
}
