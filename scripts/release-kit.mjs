#!/usr/bin/env node
// Writes kit/manifests/<VERSION>. Refuses to change a manifest that a tag already holds.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestText } from '../skills/agent-docs/kit/lib/manifest.mjs';

const SEMVER = /^\d+\.\d+\.\d+$/;

function gitIn(cwd, args) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
}

function parseRoot(argv) {
  const i = argv.indexOf('--root');
  if (i === -1) return resolve(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'agent-docs');
  if (!argv[i + 1]) throw new Error('usage: release-kit.mjs [--root <skill dir>]');
  return resolve(argv[i + 1]);
}

function main(argv) {
  const root = parseRoot(argv);
  const kitDir = join(root, 'kit');
  const version = readFileSync(join(kitDir, 'VERSION'), 'utf8').trim();
  if (!SEMVER.test(version)) throw new Error(`kit/VERSION "${version}" is not a semver version`);
  const rel = `kit/manifests/${version}`;
  const file = join(root, rel);
  const fresh = manifestText(kitDir);
  if (existsSync(file) && readFileSync(file, 'utf8') === fresh) return 0;

  if (gitIn(root, ['remote', 'get-url', 'origin']).status === 0) {
    const f = gitIn(root, ['fetch', '--tags', '--quiet']);
    if (f.status !== 0) process.stderr.write(`release-kit: warning: git fetch --tags failed (${f.stderr.trim()}); checking local tags only\n`);
  }
  const tagged = gitIn(root, ['log', '--tags', '-1', '--format=%H', '--', rel]);
  if (tagged.status === 0 && tagged.stdout.trim() !== '') {
    process.stderr.write(`${rel} is released; bump kit/VERSION and add a MIGRATIONS.md section\n`);
    return 1;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, fresh);
  process.stdout.write(`wrote ${rel}\n`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`release-kit: ${e.message}\n`);
  process.exitCode = 1;
}
