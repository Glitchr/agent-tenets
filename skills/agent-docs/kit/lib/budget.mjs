// K1: hub and directory-chain budgets (lines with claude-code, agy bytes after includes, codex chain bytes).
import { bytes, lines } from './text.mjs';

const INCLUDE = /@\[([^\]]*)\]\(([^)\s]+)\)/g;

/** Inline `@[label](path)` once (no recursion). Plain `@path` and unreadable targets stay as written. */
export function expandIncludes(hubText, readRel) {
  return hubText.replace(INCLUDE, (token, _label, rel) => {
    const content = readRel(rel);
    return content === null || content === undefined ? token : content;
  });
}

const k1 = (level, message, fix) => ({ id: 'K1', level, message, fix });

/** Budget findings for the hub and, with codex, the hub alone and each root-to-rules-dir chain. */
export function budgetFindings({ hubText, readRel, dirChains, config }) {
  const { maxLines, maxBytes, warnBytes, codexChainBytes } = config.budget;
  const out = [];
  const n = lines(hubText);
  // The line cap is Claude Code's own size guidance, so it applies only when Claude Code is in tools.
  if (config.tools.includes('claude-code') && n >= maxLines) {
    out.push(k1('error', `AGENTS.md has ${n} lines; the limit is under ${maxLines}.`,
      'move explanations to a spoke doc and keep one law line per rule in AGENTS.md'));
  }
  if (config.tools.includes('agy')) {
    const b = bytes(expandIncludes(hubText, readRel));
    if (b > maxBytes) {
      out.push(k1('error', `AGENTS.md is ${b} bytes after expanding includes; agy truncates above ${maxBytes}.`,
        'shorten law lines, move detail into a spoke doc, or split rules into a directory AGENTS.md'));
    } else if (b >= warnBytes) {
      out.push(k1('warn', `AGENTS.md is ${b} bytes after expanding includes; the agy limit is ${maxBytes}, warning from ${warnBytes}.`,
        'trim before adding more: move detail into a spoke doc'));
    }
  }
  if (config.tools.includes('codex')) {
    const hubBytes = bytes(hubText);
    // The hub alone is a chain too (codex loads it for every directory), so it is measured even with no rules dirs.
    for (const { dir, texts } of [...dirChains, { dir: null, texts: [] }]) {
      const total = texts.reduce((sum, t) => sum + bytes(t), hubBytes);
      if (total >= codexChainBytes) {
        out.push(k1('error', dir === null
          ? `AGENTS.md at the repo root is ${total} bytes; codex needs under ${codexChainBytes}.`
          : `the AGENTS.md chain for ${dir} is ${total} bytes; codex needs under ${codexChainBytes}.`,
        dir === null ? 'shrink AGENTS.md: move detail into a spoke doc' : `shrink AGENTS.md or the AGENTS.md files under ${dir}`));
      }
    }
  }
  return out;
}
