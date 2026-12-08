// Ownership model: which part of each file the kit writes. Everything outside that part is the user's.
// ownedView returns canonical text for the owned part, so a comparison ignores formatting elsewhere.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeEol, frontmatter } from './text.mjs';
import { configGet } from './git.mjs';
import { SyncError } from './errors.mjs';
import { BEGIN, END, GENERATED, CI_MARKER } from './generate.mjs';

export const MARK = '# agent-docs';
export const GITATTRIBUTES_RULE = '.githooks/* text eol=lf';
export const OWNED_GROUP_PREFIX = 'agent-docs';
export const CI_WORKFLOW = '.github/workflows/agent-docs.yml';
const KIT_DIR_MARK = '/.agents/kit/';

const HOOKS_JSON = '.agents/hooks.json';
const SETTINGS = '.claude/settings.json';
const isHookFile = (rel) => /^\.(husky|githooks)\/[^/]+$/.test(rel);
const isGithook = (rel) => rel.startsWith('.githooks/');

/** True when the repo uses husky: a `.husky/` directory on disk, or `core.hooksPath` under `.husky`. */
export function detectHusky(root) {
  return existsSync(join(root, '.husky')) || (configGet(root, 'core.hooksPath') ?? '').startsWith('.husky');
}

/** `**\/<pattern>**` for every configured vendored pattern. */
export function excludePatterns(config) {
  return config.vendored.map((p) => `**/${p.replace(/\/+$/, '')}/**`);
}

/** True for a hooks matcher-group whose every command runs a script from `.agents/kit/`. */
export function isOwnedGroup(group) {
  const hooks = group?.hooks;
  return Array.isArray(hooks) && hooks.length > 0
    && hooks.every((h) => typeof h?.command === 'string' && h.command.includes(KIT_DIR_MARK));
}

/** Parse a hooks/settings file; absent is `{}`. Throws SyncError with the fix text. */
export function parseJsonFile(rel, text) {
  if (text === null || text === undefined || text.trim() === '') return {};
  let v;
  try { v = JSON.parse(text); } catch {
    throw new SyncError(`fix ${rel}: not valid JSON; repair or remove it, then rerun \`sync\``);
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    throw new SyncError(`fix ${rel}: not valid JSON for this file (expected an object); repair it, then rerun \`sync\``);
  }
  return v;
}

/** JSON with object keys sorted, so key order and indentation never matter. */
function canon(v) {
  const sort = (x) => {
    if (Array.isArray(x)) return x.map(sort);
    if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort(x[k])]));
    return x;
  };
  return JSON.stringify(sort(v));
}

function hubBlock(text) {
  const t = normalizeEol(text);
  const begins = t.split(BEGIN).length - 1;
  const ends = t.split(END).length - 1;
  if (begins === 0 && ends === 0) return '';
  const start = t.indexOf(BEGIN);
  const stop = t.indexOf(END);
  if (begins !== 1 || ends !== 1 || stop < start) throw new SyncError('fix the agent-docs markers in AGENTS.md');
  return t.slice(start, stop + END.length) + '\n';
}

function hooksJsonView(text) {
  const owned = Object.fromEntries(Object.entries(parseJsonFile(HOOKS_JSON, text))
    .filter(([k]) => k.startsWith(OWNED_GROUP_PREFIX)));
  return Object.keys(owned).length ? canon(owned) : '';
}

function settingsView(text, config) {
  const s = parseJsonFile(SETTINGS, text);
  const out = {};
  const expected = new Set(excludePatterns(config));
  const ex = Array.isArray(s.claudeMdExcludes) ? s.claudeMdExcludes.filter((e) => expected.has(e)).sort() : [];
  if (ex.length) out.claudeMdExcludes = ex;
  const hooks = {};
  if (s.hooks && typeof s.hooks === 'object') {
    for (const [event, groups] of Object.entries(s.hooks)) {
      const owned = Array.isArray(groups) ? groups.filter(isOwnedGroup) : [];
      if (owned.length) hooks[event] = owned;
    }
  }
  if (Object.keys(hooks).length) out.hooks = hooks;
  // 2.0.3: the key switches every hook off, the kit's included, so only its owner sets it by hand.
  if ('disableAllHooks' in s) out.disableAllHooks = s.disableAllHooks;
  return Object.keys(out).length ? canon(out) : '';
}

const markedLines = (text) => normalizeEol(text).split('\n').filter((l) => l.trimEnd().endsWith(MARK)).join('\n');

/**
 * The owned part of a hook file: its marked lines, plus every command line above the first of them
 * (2.0.3). Any command there can end the script before the kit's line runs, and the shell has too many
 * ways to do that for a denylist, so this fails closed: agents add lines below the kit's line, and
 * owners edit the ones above it themselves.
 */
function hookView(text) {
  const lines = normalizeEol(text).split('\n');
  const first = lines.findIndex((l) => l.trimEnd().endsWith(MARK));
  const above = (first === -1 ? [] : lines.slice(0, first))
    .filter((l) => l.trim() !== '' && !/^\s*#/.test(l))
    .map((l) => `above: ${l.trim()}`);
  // the shebang picks the interpreter: `#!/bin/true` would run nothing
  const shebang = first > 0 && lines[0].startsWith('#!') ? `shebang: ${lines[0].trim()}` : '';
  return [shebang, ...above, markedLines(text)].filter((s) => s !== '').join('\n');
}

function gitattributesView(text) {
  const lines = normalizeEol(text).split('\n');
  const out = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i].trimEnd() === MARK && lines[i + 1].trimEnd() === GITATTRIBUTES_RULE) out.push(lines[i], lines[i + 1]);
  }
  return out.join('\n');
}

/** True when `text` is a kit-generated file: the marker is the first line after any frontmatter. */
export function isGenerated(text) {
  return frontmatter(text).body.split('\n')[0] === GENERATED;
}

/** True when `text` is the kit's CI workflow: the YAML marker is its first line. */
export function isGeneratedYaml(text) {
  return normalizeEol(text ?? '').split(String.fromCharCode(10))[0] === CI_MARKER;
}

/** The owned part ignoring the husky decision; `null` when the path has no owned part. */
export function ownedPart(rel, text, config) {
  const t = text ?? '';
  if (rel === 'AGENTS.md') return hubBlock(t);
  if (rel === HOOKS_JSON) return hooksJsonView(text);
  if (rel === SETTINGS) return settingsView(text, config);
  if (isHookFile(rel)) return hookView(t);
  if (rel === '.gitattributes') return gitattributesView(t);
  if (rel === CI_WORKFLOW) return isGeneratedYaml(t) ? normalizeEol(t) : null;
  return isGenerated(t) ? normalizeEol(t) : null;
}

/**
 * The kit-owned part of `text` as canonical text, or null when `rel` has none. In a husky repo the owned
 * part of `.githooks/*` and `.gitattributes` is empty, which is how a repo that moved to husky loses them.
 */
export function ownedView(rel, text, config, ctx) {
  if (ctx?.husky && (isGithook(rel) || rel === '.gitattributes')) return '';
  return ownedPart(rel, text, config);
}
