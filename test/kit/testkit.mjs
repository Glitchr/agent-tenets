// Test helpers; not shipped. Import this FIRST in every test file: the skills repo's pre-commit hook
// runs the tests with the outer commit's git env set, and in-process git() calls inherit process.env.
for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_PREFIX', 'GIT_OBJECT_DIRECTORY']) {
  delete process.env[k];
}

import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { shippedFiles, manifestText } from '../../skills/agent-docs/kit/lib/manifest.mjs';

const KIT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills', 'agent-docs', 'kit');
const created = [];

function run(root, args) {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
}

function put(root, rel, text) {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
}

/**
 * A temp git repo holding `files`, with a local identity. `commit` makes one commit; `husky` adds an
 * empty .husky/pre-commit and points core.hooksPath at .husky (a minimal stand-in for husky: a test
 * needing husky 9 fidelity should set up .husky/_ itself); `kit` installs every shipped kit file
 * into .agents/kit/ plus a MANIFEST (VERSION is a shipped file).
 */
export function makeRepo(files, { commit = true, husky = false, kit = false, objectFormat = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'agent-docs-'));
  created.push(root);
  run(root, objectFormat ? ['init', '-q', `--object-format=${objectFormat}`] : ['init', '-q']);
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'], ['core.autocrlf', 'false'],
    // Windows behaves as filemode=false; pin it so a POSIX run records the same 100644 a Windows run does.
    ['core.filemode', 'false']]) run(root, ['config', k, v]);
  for (const [rel, text] of Object.entries(files)) put(root, rel, text);
  if (husky) {
    put(root, '.husky/pre-commit', '#!/bin/sh\n');
    run(root, ['config', 'core.hooksPath', '.husky']);
  }
  if (kit) {
    for (const rel of shippedFiles(KIT_DIR)) {
      const dest = join(root, '.agents', 'kit', rel);
      if (existsSync(dest)) continue; // a file the caller supplied (a VERSION fixture) wins
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(join(KIT_DIR, rel), dest);
    }
    put(root, '.agents/kit/MANIFEST', manifestText(KIT_DIR));
  }
  if (commit) {
    run(root, ['add', '-A']);
    run(root, ['commit', '-q', '--allow-empty', '-m', 'init']);
  }
  return root;
}

/** A plain (non-git) temp dir removed by cleanup(); for tests whose paths must have no .git ancestor. */
export function makeTempDir(prefix = 'agent-docs-tmp-') {
  const d = mkdtempSync(join(tmpdir(), prefix));
  created.push(d);
  return d;
}

export function cleanup() {
  for (const d of created.splice(0)) rmSync(d, { recursive: true, force: true });
}
