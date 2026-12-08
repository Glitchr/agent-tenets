// Pure text helpers: line endings, size, markdown sections, frontmatter and globs.
// `frontmatter` and `matchGlob` are the only parser and matcher in the kit.

/** CRLF and lone CR to LF, so content compares equal across Windows and POSIX checkouts. */
export function normalizeEol(s) {
  return s.replace(/\r\n?/g, '\n');
}

/** UTF-8 byte length. */
export function bytes(s) {
  return Buffer.byteLength(s, 'utf8');
}

/** Newline count plus one for a final line without a newline (`wc -l`, +1 when no trailing `\n`). */
export function lines(s) {
  if (s === '') return 0;
  const n = (s.match(/\n/g) || []).length;
  return s.endsWith('\n') ? n : n + 1;
}

const HEADING = /^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^[ \t]*(```|~~~)/;

/** Split markdown into headed sections; text before the first heading is dropped. Fenced `#` lines are not headings. */
export function sections(md) {
  const out = [];
  let cur = null;
  let fenced = false;
  for (const line of normalizeEol(md).split('\n').map((l, i, a) => (i < a.length - 1 ? l + '\n' : l))) {
    const bare = line.replace(/\n$/, '');
    if (FENCE.test(bare)) fenced = !fenced;
    const m = fenced ? null : HEADING.exec(bare);
    if (m) {
      cur = { heading: m[2], level: m[1].length, body: '' };
      out.push(cur);
    } else if (cur) {
      cur.body += line;
    }
  }
  return out;
}

function scalar(raw) {
  const v = raw.trim();
  if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) || (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) {
    return v.slice(1, -1);
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null' || v === '~') return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

function flowList(raw) {
  const inner = raw.trim().slice(1, -1);
  const items = [];
  let cur = '';
  let quote = null;
  for (const ch of inner) {
    if (quote) { cur += ch; if (ch === quote) quote = null; } else if (ch === '"' || ch === "'") { quote = ch; cur += ch; } else if (ch === ',') { items.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim() !== '') items.push(cur);
  return items.map(scalar);
}

/** Parse a leading `---` YAML block (scalars, flow lists, block lists). `data` is null without frontmatter. */
export function frontmatter(md) {
  const text = normalizeEol(md);
  if (!text.startsWith('---\n')) return { data: null, body: text };
  const close = /\n---(?=\n|$)/g;
  close.lastIndex = 3;
  const hit = close.exec(text);
  if (!hit) return { data: null, body: text };
  const end = hit.index;
  const after = text.indexOf('\n', end + 1);
  const block = text.slice(4, end + 1);
  const body = after === -1 ? '' : text.slice(after + 1);
  const data = {};
  let listKey = null;
  for (const line of block.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    const item = /^\s+-\s+(.*)$/.exec(line) || /^-\s+(.*)$/.exec(line);
    if (item && listKey !== null) { data[listKey].push(scalar(item[1])); continue; }
    const kv = /^([A-Za-z0-9_.-]+):[ \t]*(.*)$/.exec(line);
    if (!kv) continue;
    const [, key, rest] = kv;
    if (rest === '') { data[key] = []; listKey = key; continue; }
    listKey = null;
    data[key] = rest.trim().startsWith('[') && rest.trim().endsWith(']') ? flowList(rest) : scalar(rest);
  }
  return { data, body };
}

const globCache = new Map();
function globRegex(glob) {
  let re = globCache.get(glob);
  if (re) return re;
  let src = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') { src += '(?:.*/)?'; i += 2; } else { src += '.*'; i += 1; }
      } else src += '[^/]*';
    } else if (c === '?') src += '[^/]';
    else src += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  re = new RegExp(`^${src}$`);
  globCache.set(glob, re);
  return re;
}

/** Match a `/`-separated path against a glob with `**` (any depth), `*` (within a segment) and `?`. */
export function matchGlob(path, glob) {
  return globRegex(glob).test(path);
}
