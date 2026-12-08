#!/usr/bin/env node
// PreToolUse guard for Claude Code and Antigravity (agy). Installed at <repo>/.agents/kit/guard.mjs, so
// the repo root is two levels above this file (agy runs hooks with cwd `.agents/` and reports the launch
// subdirectory as its workspace; neither is the root).
//   G1 no CLAUDE.md / CLAUDE.local.md      G2 no growing AGENTS.md past its budget
//   G3 no edits to kit-owned parts         G4 no git-hook bypass from a shell call (D9)
// Fails open on every error: Claude gets empty output, agy {"decision":"allow"}. Always exits 0.
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, relative, dirname, basename, join, parse, isAbsolute, sep, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runEntry } from './lib/entry.mjs';
import { parseCall, formatDecision } from './lib/calls.mjs';
import { bypassReason, envReason, nodeOptionsLoads } from './lib/bypass.mjs';
import { budgetFindings } from './lib/budget.mjs';
import { parseConfig, DEFAULT_CONFIG } from './lib/config.mjs';
import { isVendored } from './lib/discover.mjs';
import { readText } from './lib/fsio.mjs';
import { ownedView, detectHusky } from './lib/ownership.mjs';
import { bytes, normalizeEol } from './lib/text.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONFIG = '.agents/kit/config.json';
/** The tools the guard won't let an agent drop from `tools`, in reporting order, with what dropping each costs. */
const TOOL_STAKES = {
  'claude-code': 'the 200-line hub cap, the Claude adapters and this guard\'s Claude hook',
  agy: 'agy\'s byte cap on the hub and the agy guard and directory-rule hooks',
  codex: 'Codex\'s byte cap on each `AGENTS.md` chain',
};
const SETTINGS = '.claude/settings.json';
const SETTINGS_LOCAL = '.claude/settings.local.json';
const CLAUDE_FILE = /^claude(\.local)?\.md$/i;

const CLAUDE_FIX = 'Put Claude-only notes in `.claude/rules/claude.md`; repo rules go in `AGENTS.md`.';
const LOCAL_FIX = 'A contributor who wants a CLAUDE.local.md sets Claude\'s "Project instructions" to `claude-md-and-agents-md` and creates it themselves.';

const FOLD_CASE = process.platform === 'win32' || process.platform === 'darwin';
const KIT_PATHS = ['AGENTS.md', '.agents/hooks.json', '.claude/settings.json', '.gitattributes', '.github/workflows/agent-docs.yml'];

// NTFS writes `AGENTS.md.`, `AGENTS.md ` and `AGENTS.md::$DATA` to AGENTS.md
function ntfsSeg(seg) {
  const clean = seg.replace(/:.*$/, '').replace(/[. ]+$/, '');
  return clean === '' ? seg : clean;
}

/** An absolute path with each segment after the drive cleaned as NTFS would (Windows only). */
function ntfsAbs(abs) {
  if (process.platform !== 'win32') return abs;
  const { root } = parse(abs);
  return root + abs.slice(root.length).split(sep).map(ntfsSeg).join(sep);
}

/**
 * The repo-relative path with every kit-known path in its canonical case. On a case-insensitive
 * filesystem `agents.md` and `.Claude/Settings.json` name the kit's files, so G2/G3 and the owned-file
 * test must match them; this is the one place that folds case.
 */
export function canonRel(path, fold = FOLD_CASE) {
  if (!fold) return path;
  const rel = path.split('/').map(ntfsSeg).join('/');
  const lower = rel.toLowerCase();
  const known = KIT_PATHS.find((p) => p.toLowerCase() === lower);
  if (known) return known;
  const hook = /^\.(husky|githooks)\/([^/]+)$/i.exec(rel);
  if (hook) return `.${hook[1].toLowerCase()}/${hook[2]}`;
  if (/(^|\/)agents\.md$/i.test(rel)) return rel.replace(/[^/]+$/, 'AGENTS.md');
  return rel;
}

/**
 * `p` with its nearest existing ancestor canonicalized, so an 8.3 short name (`C:\PROGRA~1`), a different
 * drive-letter case or a link to the repo all compare equal to the root (2.0.3). The missing tail is kept.
 */
function realish(p) {
  const tail = [];
  for (let cur = p; ;) {
    try { return join(realpathSync.native(cur), ...tail); } catch { /* not there yet: go up */ }
    const up = dirname(cur);
    if (up === cur) return p;
    tail.unshift(basename(cur));
    cur = up;
  }
}

/** `abs` relative to `dir` ('' for `dir` itself), or null when it is outside `dir`. */
function relIn(dir, abs) {
  const rel = relative(dir, abs);
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? null : rel;
}

/**
 * The repo's git dirs. In a linked worktree or a `--separate-git-dir` repo, `.git` is a file naming a git
 * dir outside the repo, and `commondir` there names the one that holds `config` and `hooks/` (2.0.3).
 */
function gitDirs(root) {
  const dot = join(root, '.git');
  let text;
  try { text = readFileSync(dot, 'utf8'); } catch { return [realish(dot)]; } // a directory, or none
  const m = /^gitdir:\s*(.+?)\s*$/m.exec(text);
  if (!m) return [realish(dot)];
  const dir = resolve(root, m[1]);
  let common = dir;
  try { common = resolve(dir, readFileSync(join(dir, 'commondir'), 'utf8').trim()); } catch { /* not a worktree */ }
  return [dot, dir, common].map(realish);
}

const gitState = (shown) => `Blocked: \`${shown}\` is git's own state (config, hooks), which decides whether the repo's hooks run. Its owner changes it with \`git config\` in their own terminal.`;

const USER_SETTINGS = ['settings.json', 'settings.local.json'];

/** Deny text when settings JSON would switch every hook off or preload code into them, else null. */
function hookTamper(shown, after) {
  if (after === null) return null;
  let s;
  try { s = JSON.parse(after); } catch { return null; }
  if (s?.disableAllHooks) {
    return `Blocked: \`disableAllHooks\` in \`${shown}\` switches off every hook, this guard and the version notice included. Its owner sets it by hand if they mean to.`;
  }
  // settings env reaches every hook and every shell the agent opens, so it gets the shell's env rules
  const env = s?.env && typeof s.env === 'object' ? s.env : {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== 'string') continue;
    const why = envReason(k, v) ?? (nodeOptionsLoads(k, v) ? 'a NODE_OPTIONS preload runs code inside every hook, this guard included.' : null);
    if (why) return `Blocked: \`env\` in \`${shown}\` reaches every hook and shell, and ${why} Its owner sets it by hand if they mean to.`;
  }
  return null;
}

/** Where Claude Code keeps user settings: `CLAUDE_CONFIG_DIR` when set, and `~/.claude` regardless. */
function claudeHomes() {
  return [process.env.CLAUDE_CONFIG_DIR, join(homedir(), '.claude')].filter(Boolean).map(realish);
}

/** The deny reason for a write outside the repo: its git dirs and the user's Claude settings. */
function outsideReason(root, call, abs) {
  if (gitDirs(root).some((d) => relIn(d, abs) !== null)) return gitState(abs);
  if (!claudeHomes().some((h) => USER_SETTINGS.some((n) => relIn(join(h, n), abs) === ''))) return null;
  let before = null;
  try { before = readFileSync(abs, 'utf8'); } catch { /* a new file */ }
  return hookTamper(abs, resultOf(call, before));
}

// A malformed config.json keeps G1, G3 and G4 running on DEFAULT_CONFIG (2.0.3: an agent that breaks the
// config must not switch ownership off); only G2, which reads the repo's budgets, is skipped.
function loadConfig(root) {
  try { return { config: parseConfig(readText(root, CONFIG)), ok: true }; } catch { return { config: DEFAULT_CONFIG, ok: false }; }
}

const sameRel = (a, b) => (FOLD_CASE ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Deny text for a write under `.agents/kit/` other than config.json: the installer and `sync` own that code. */
function kitCode(rel) {
  const lower = FOLD_CASE ? rel.toLowerCase() : rel;
  if (lower.startsWith('.git/')) return gitState(rel);
  if (lower.startsWith('.husky/_/')) {
    return `Blocked: \`${rel}\` is husky's generated runtime; every git hook runs through it. \`npx husky\` regenerates it.`;
  }
  if (!lower.startsWith('.agents/kit/') || sameRel(rel, CONFIG)) return null;
  return `Blocked: \`${rel}\` is kit code, written only by the installer and \`sync\`. To change the kit, change the agent-docs skill and run \`node <skill>/scripts/install-kit.mjs\`; settings go in \`${CONFIG}\`.`;
}

function g1(rel, config) {
  const name = posix.basename(rel);
  if (!CLAUDE_FILE.test(name) || rel.toLowerCase().startsWith('.claude/rules/') || isVendored(rel, config)) return null;
  const local = /local/i.test(name);
  return `Blocked: \`${rel}\` stops Claude loading \`AGENTS.md\`, so the repo's rules would not reach every agent. ${CLAUDE_FIX}${local ? ` ${LOCAL_FIX}` : ''}`;
}

/** The file after the call, or null when it can't be computed (the tool then fails on its own). */
function resultOf(call, before) {
  return call.apply(before ?? '');
}

/**
 * An edit the guard can't replay (its target text isn't found). The tool's own matching can differ from
 * ours (line endings, Unicode), so on a file with kit-owned parts that gap fails closed (2.0.3).
 */
function unappliable(rel, config, before) {
  let owned;
  try { owned = ownedView(rel, before, config, { husky: false }) ?? ''; } catch { return null; }
  return owned === '' ? null
    : `Blocked: the guard could not find this edit's target in \`${rel}\`, which has kit-owned parts; make the edit target exact text from the file.`;
}

function g3(root, call, rel, config, before, after) {
  const needsHusky = rel.startsWith('.githooks/') || rel === '.gitattributes';
  const ctx = { husky: needsHusky ? detectHusky(root) : false };
  let was;
  try { was = ownedView(rel, before, config, ctx) ?? ''; } catch { return null; } // already broken: editable
  let now;
  try { now = ownedView(rel, after, config, ctx) ?? ''; } catch {
    return posix.basename(rel) === 'AGENTS.md'
      ? `Blocked: the agent-docs markers would become unbalanced; edit outside the managed block of \`${rel}\`.`
      : `Blocked: \`${rel}\` would no longer parse, so its kit-owned parts could not be kept; keep it valid.`;
  }
  if (was !== '' && call.ambiguous?.(before ?? '')) {
    return `Blocked: ambiguous edit to a kit-owned file; make the target unique or edit outside the managed block of \`${rel}\`.`;
  }
  if (was === now) return null;
  // an adapter, the maintaining doc or the CI workflow: the owned part is the whole file (2.1.0)
  const whole = (was !== '' && was === normalizeEol(before ?? '')) || (now !== '' && now === normalizeEol(after));
  if (whole) {
    return `Blocked: the whole file is generated by \`sync\`, so \`${rel}\` is not hand-editable. Change its source (\`.agents/kit/config.json\`, or the directory \`AGENTS.md\` it imports) and run \`node .agents/kit/agent-docs.mjs sync\`.`;
  }
  const source = rel === 'AGENTS.md' ? 'the "Docs rules" block is generated by `sync`; change the kit config or the skill instead'
    : 'this part is generated by `sync`; change `.agents/kit/config.json` instead';
  return `Blocked: ${source}. Edit the rest of \`${rel}\` freely, then run \`node .agents/kit/agent-docs.mjs sync\` if the generated part needs to change.`;
}

function g2(root, rel, config, before, after) {
  if (posix.basename(rel) !== 'AGENTS.md' || isVendored(rel, config)) return null;
  if (bytes(after) <= bytes(before ?? '')) return null; // shrinking is always allowed
  const readRel = (p) => readText(root, p);
  let findings;
  if (rel === 'AGENTS.md') {
    findings = budgetFindings({ hubText: after, readRel, dirChains: [], config });
  } else {
    const dirs = posix.dirname(rel).split('/');
    const texts = dirs.map((_, i) => {
      const p = `${dirs.slice(0, i + 1).join('/')}/AGENTS.md`;
      return p === rel ? after : readRel(p);
    }).filter((t) => t !== null);
    const codexOnly = { ...config, tools: config.tools.filter((t) => t === 'codex'), budget: { ...config.budget, maxLines: Infinity } };
    findings = budgetFindings({ hubText: readRel('AGENTS.md') ?? '', readRel, dirChains: [{ dir: posix.dirname(rel), texts }], config: codexOnly });
  }
  const errors = findings.filter((f) => f.level === 'error');
  if (errors.length === 0) return null;
  return `Blocked: this change makes \`${rel}\` too big. ${errors[0].message} Fix: ${errors[0].fix}.`;
}

/** The deny reason for `call`, or null to allow. */
export function decide(call, root, cwd) {
  const { config, ok } = loadConfig(root);
  if (call.kind === 'shell') {
    if (!call.command) return null;
    const lower = call.command.toLowerCase();
    const hooksPath = lower.includes('hookspath') ? (detectHusky(root) ? '.husky/_' : '.githooks') : '.githooks';
    return bypassReason(call.command, { hooksPath });
  }
  if (call.kind !== 'write' && call.kind !== 'edit') return null;
  if (!call.path) return null;
  const abs = ntfsAbs(realish(resolve(typeof cwd === 'string' && cwd !== '' ? cwd : process.cwd(), call.path)));
  const inside = relIn(realish(root), abs);
  if (inside === '') return null;
  if (inside === null) return outsideReason(root, call, abs);
  const rel = canonRel(inside.split(sep).join('/'));
  const denied = g1(rel, config);
  if (denied) return denied;
  const kitFile = kitCode(rel);
  if (kitFile) return kitFile;
  const before = readText(root, rel);
  const after = resultOf(call, before);
  if (after === null) return unappliable(rel, config, before);
  if (sameRel(rel, SETTINGS_LOCAL) || sameRel(rel, SETTINGS)) {
    const tamper = hookTamper(rel, after);
    if (tamper) return tamper;
  }
  if (sameRel(rel, CONFIG)) {
    let next;
    try { next = parseConfig(after); } catch {
      return `Blocked: \`${CONFIG}\` would no longer parse, and the kit would fall back to its defaults; keep it valid JSON.`;
    }
    // A missing file reads as the defaults (profile full, trailer required); a malformed one protects nothing.
    let was = null;
    try { was = parseConfig(before); } catch { /* malformed: nothing to protect */ }
    if (was?.ci === 'github' && next.ci !== 'github') {
      return `Blocked: turning \`ci\` off removes the CI backstop (\`.github/workflows/agent-docs.yml\`). Its owner changes it by hand.`;
    }
    if (was?.profile === 'full' && next.profile === 'lite') {
      return 'Blocked: switching `profile` from `full` to `lite` turns off the commit-msg and pre-push hooks and checks K5, K6 and K8. Its owner changes it by hand.';
    }
    if (was?.rulesChangedTrailer === 'required' && next.rulesChangedTrailer !== 'required') {
      return 'Blocked: turning `rulesChangedTrailer` off lets commits drop rule lines without saying why. Its owner changes it by hand.';
    }
    if (was?.staleness === 'strict' && next.staleness !== 'strict') {
      return 'Blocked: switching `staleness` from `strict` to `warn` lets a push go out with stale spokes. Its owner changes it by hand.';
    }
    if (was?.referenceCheck === 'error' && next.referenceCheck !== 'error') {
      return 'Blocked: switching `referenceCheck` from `error` to `warn` lets dead links and paths (K5) through. Its owner changes it by hand.';
    }
    // Dropping a tool drops its budget; for claude-code and agy the next sync also strips that tool's guard hook.
    const gone = Object.keys(TOOL_STAKES).find((t) => (was?.tools ?? []).includes(t) && !next.tools.includes(t));
    if (gone) return `Blocked: removing \`${gone}\` from \`tools\` drops ${TOOL_STAKES[gone]}. Its owner changes it by hand.`;
    return null;
  }
  return g3(root, call, rel, config, before, after) ?? (ok ? g2(root, rel, config, before, after) : null);
}

/** The caller of a raw payload, for the fail-open answer; unknown callers get agy's form (Claude ignores it, F35). */
function callerOf(raw) {
  try { return parseCall(JSON.parse(raw))?.caller ?? 'agy'; } catch { return 'agy'; }
}

/** The stdout for a raw stdin payload. Throws on an internal error; `fallback` is the fail-open answer. */
export function guard(raw, root = REPO_ROOT) {
  const input = JSON.parse(raw);
  const call = parseCall(input);
  if (!call) return formatDecision('agy', null);
  return formatDecision(call.caller, decide(call, root, input.cwd));
}

export const fallback = (raw) => formatDecision(callerOf(raw), null);

function main() {
  let raw = '';
  try { raw = readFileSync(0, 'utf8'); } catch { /* no stdin: allow */ }
  runEntry('guard', () => { process.stdout.write(guard(raw)); }, {
    mode: 'guard', version: 'unknown', fallback: () => { process.stdout.write(fallback(raw)); },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
