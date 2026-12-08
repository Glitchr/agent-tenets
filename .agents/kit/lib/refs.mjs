// K5: do the references in docs still point at things that exist? Pure: the caller supplies the files,
// the tracked paths and a lookup for code identifiers.
import { posix } from 'node:path';
import { normalizeEol, sections, matchGlob } from './text.mjs';

const FENCED = /^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm;
const INLINE = /`([^`\n]+)`/g;
const LINK = /(@?)\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
const CALL = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\(\)$/;
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:\/\/|\/\/|(?:mailto|tel|data|file):)/i;

const unfenced = (text) => text.replace(FENCED, '');
const dropInline = (text) => text.replace(INLINE, '_');

/** Link targets in `text` (fenced code and inline code excluded): [{target, include}]. */
export function markdownLinks(text) {
  const out = [];
  for (const m of dropInline(unfenced(normalizeEol(text))).matchAll(LINK)) out.push({ target: m[2], include: m[1] === '@' });
  return out;
}

/** Repo-relative path a link in `fromRel` points at; null when it is not a local path (URL, anchor, absolute). */
export function linkPath(fromRel, target) {
  if (EXTERNAL.test(target) || /^[#/~$]/.test(target)) return null;
  let path = target.split('#')[0].split('?')[0];
  try { path = decodeURIComponent(path); } catch { /* keep the raw path */ }
  if (path === '') return null;
  return posix.normalize(posix.join(posix.dirname(fromRel), path)).replace(/\/+$/, '');
}

function trackedIndex(tracked) {
  const dirs = new Set();
  for (const f of tracked) {
    for (let i = f.indexOf('/'); i !== -1; i = f.indexOf('/', i + 1)) dirs.add(f.slice(0, i));
  }
  const files = new Set(tracked);
  return (p) => files.has(p) || dirs.has(p);
}

/** Text of `text` outside any "Drift fixed" section (the record of retired names), headings included. */
function checkedText(text) {
  const out = [];
  let skip = null;
  for (const s of sections(`# _preamble\n${normalizeEol(text)}`)) {
    if (skip !== null && s.level <= skip) skip = null;
    if (skip === null && /^drift fixed/i.test(s.heading.trim())) skip = s.level;
    if (skip === null) out.push(`${s.heading === '_preamble' ? '' : s.heading}\n${s.body}`);
  }
  return out.join('\n');
}

function pathToken(raw) {
  let t = raw.replace(/^\.\//, '').replace(/:\d+(?:[-:]\d+)*$/, '').replace(/#.*$/, '');
  if (/[<>{}]|\.\.\./.test(t)) return null;
  const last = t.split('/').pop();
  const isPath = t.endsWith('/') || (t.includes('/') && /\.[A-Za-z0-9]+$/.test(last));
  return isPath ? t : null;
}

/**
 * K5 findings. `files` maps repo-relative path to text; `tracked` lists tracked paths (an ignored file
 * on disk does not count); `codeText(id)` says whether a tracked source file mentions the identifier.
 */
export function referenceFindings({ files, tracked, codeText, config }) {
  const level = config.referenceCheck === 'error' ? 'error' : 'warn';
  const exists = trackedIndex(tracked);
  const allowed = (t) => config.referenceAllowlist.some((a) => a === t || matchGlob(t, a));
  const fixPath = 'update the reference to a tracked path, or add it to referenceAllowlist in `.agents/kit/config.json`';
  const out = [];
  for (const rel of Object.keys(files).sort()) {
    const text = checkedText(files[rel]);
    const seen = new Set();
    const add = (key, message, fix) => { if (!seen.has(key)) { seen.add(key); out.push({ id: 'K5', level, message: `${rel}: ${message}`, fix }); } };
    for (const { target, include } of markdownLinks(text)) {
      if (allowed(target)) continue;
      const rootRel = include ? posix.normalize(target.split('#')[0]) : null;
      const rel2 = linkPath(rel, target);
      if (rel2 === null && rootRel === null) continue;
      if ((rel2 !== null && exists(rel2)) || (rootRel !== null && exists(rootRel))) continue;
      add(`l:${target}`, `link \`${target}\` does not resolve to a tracked file`, fixPath);
    }
    for (const m of unfenced(text).matchAll(INLINE)) {
      const token = m[1].trim();
      if (token === '' || /\s/.test(token) || EXTERNAL.test(token) || /^[~/$]/.test(token) || /^[A-Za-z]:[\/]/.test(token)) continue;
      if (CALL.test(token)) {
        const id = token.slice(0, -2).split('.').pop();
        if (!allowed(token) && !codeText(id)) {
          add(`c:${token}`, `\`${token}\` appears in no tracked source file`, 'rename the reference, or add it to referenceAllowlist in `.agents/kit/config.json`');
        }
        continue;
      }
      const path = pathToken(token);
      if (path === null || allowed(token) || allowed(path)) continue;
      const ok = path.includes('*')
        ? tracked.some((f) => matchGlob(f, path))
        : exists(path.replace(/\/+$/, '')) || exists(posix.join(posix.dirname(rel), path).replace(/\/+$/, ''));
      if (!ok) add(`p:${token}`, `\`${token}\` is not a tracked file or directory`, fixPath);
    }
  }
  return out;
}
