#!/usr/bin/env node
// Antigravity (agy) PreToolUse hook: delivers directory rules (<dir>/AGENTS.md), which agy never loads.
// Install at <repo>/.agents/hooks/nested-agents.mjs; .agents/hooks.json runs
// node hooks/nested-agents.mjs <dir> [<dir> ...]
// Each <dir> is relative to the repo root, which is two levels above this file (not agy's
// workspacePaths: launched in a subdirectory, agy reports that subdirectory as the workspace). Only
// listed directories are delivered, so a dependency's AGENTS.md (node_modules) never reaches the agent.
// The first file-tool call under a listed directory is denied once, with that file's text as the
// reason (agy shows it to the agent). Later calls in the same conversation pass.
// Fail open: any error prints allow, so a broken hook never blocks work.
import { readFileSync, mkdirSync, openSync, closeSync, unlinkSync, lstatSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, userInfo } from 'node:os';
import { createHash } from 'node:crypto';

const ALLOW = { decision: 'allow' };
const PATH_KEYS = ['Path'];
const WIN = process.platform === 'win32';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const fold = (s) => (WIN ? s.toLowerCase() : s);
const LISTED = new Set(
  process.argv.slice(2).map((d) => fold(d.replace(/\\/g, '/').replace(/^\.\/|\/+$/g, ''))).filter(Boolean),
);

function main() {
  if (LISTED.size === 0) return ALLOW;
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const args = input?.toolCall?.args;
  const target = PATH_KEYS.map((k) => args?.[k]).find((v) => typeof v === 'string' && v !== '');
  const conversationId = input?.conversationId;
  if (!target || typeof conversationId !== 'string' || conversationId === '') return ALLOW;

  const file = resolve(typeof input.cwd === 'string' ? input.cwd : process.cwd(), target);
  if (!isInside(REPO_ROOT, file)) return ALLOW;
  const root = REPO_ROOT;

  const candidates = [];
  for (const dir of nestedDirs(root, file)) {
    const rel = relative(root, dir);
    if (!LISTED.has(fold(rel.split(sep).join('/')))) continue;
    const text = readAgentsMd(dir);
    if (text !== null) candidates.push({ dir, rel, text });
  }
  if (candidates.length === 0) return ALLOW;

  const pending = claim(join(stateRoot(), conversationId.replace(/[^A-Za-z0-9._-]/g, '_')), candidates);
  return pending.length === 0 ? ALLOW : { decision: 'deny', reason: reasonFor(pending) };
}

// relative() compares case-insensitively on win32 and returns an absolute path across drives.
function isInside(root, file) {
  const rel = relative(root, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Directories between the root (excluded: agy loads the root AGENTS.md itself) and the file,
// outermost first. Built from the relative path, so no case-sensitive comparison is needed.
function nestedDirs(root, file) {
  const segments = relative(root, file).split(sep).slice(0, -1);
  return segments.map((_, i) => join(root, ...segments.slice(0, i + 1)));
}

function readAgentsMd(dir) {
  try {
    return readFileSync(join(dir, 'AGENTS.md'), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err; // exists but unreadable: fail open rather than skip the rules silently
  }
}

// Per-user, owner-only state root, so another local user cannot pre-create or redirect it.
function stateRoot() {
  if (process.env.NESTED_AGENTS_STATE_DIR) return process.env.NESTED_AGENTS_STATE_DIR;
  const dir = join(tmpdir(), `agy-nested-agents-${userInfo().username}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!WIN) {
    const st = lstatSync(dir); // lstat: a planted symlink must not pass for the user's own dir
    if (!st.isDirectory() || st.uid !== process.getuid() || (st.mode & 0o077) !== 0) {
      throw new Error('state dir is not a private directory of this user');
    }
  }
  return dir;
}

// One marker file per delivered directory, created with O_EXCL ('wx'): of several parallel calls,
// exactly one creates it and delivers; the others see EEXIST and pass. Claiming before denying means
// a failed claim lands in the fail-open path, so the same rules are never denied twice.
function claim(convDir, candidates) {
  mkdirSync(convDir, { recursive: true, mode: 0o700 });
  const won = [];
  try {
    for (const c of candidates) {
      const marker = join(convDir, createHash('sha256').update(fold(c.dir)).digest('hex').slice(0, 32));
      try {
        closeSync(openSync(marker, 'wx'));
        won.push({ ...c, marker });
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
  } catch (err) {
    for (const w of won) try { unlinkSync(w.marker); } catch { /* best effort */ }
    throw err;
  }
  return won;
}

function reasonFor(pending) {
  const blocks = pending.map((p) => `Rules from ${join(p.rel, 'AGENTS.md')}:\n\n${p.text.trim()}`);
  return [
    'This call was paused once so you see the directory rules that apply to it.',
    ...blocks,
    'Check the call against these rules, change it if they require, then retry.',
  ].join('\n\n');
}

let out;
try {
  out = main();
} catch {
  out = ALLOW;
}
process.stdout.write(JSON.stringify(out));
