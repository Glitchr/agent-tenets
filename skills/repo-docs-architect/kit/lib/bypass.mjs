// G4: detects an agent's attempt to bypass the git hooks. Humans bypass in their own terminal (D9), so
// the reason hands them the exact command. The command is tokenized with POSIX and PowerShell quoting;
// message values (-m, -F) are dropped first, so a commit message that mentions --no-verify passes.

const SEPARATORS = new Set([';', '&', '|', '\n', '(', ')', '{', '}']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'pwsh', 'powershell', 'cmd']);
const SHELL_FLAGS = new Set(['-c', '-command', '-c:', '/c', '-lc']);
const VALUE_SHORT = new Set(['m', 'F', 'C', 'c', 't']); // take the rest of the token, or the next token
const ATTACHED_SHORT = new Set(['u', 'S']); // take the rest of the token only
const VALUE_LONG = new Set(['--message', '--file']);
const READ_FLAGS = new Set(['--get', '--get-all', '--get-regexp', '--list', '-l', '--show-origin']);
const UNSET_FLAGS = new Set(['--unset', '--unset-all', '--remove-section', 'unset']);

/** Split into statements of unquoted words. */
function tokenize(cmd) {
  const statements = [];
  let words = [];
  let word = null;
  const endWord = () => { if (word !== null) { words.push(word); word = null; } };
  const endStatement = () => { endWord(); if (words.length) statements.push(words); words = []; };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (ch === "'") {
      word ??= '';
      for (i++; i < cmd.length && cmd[i] !== "'"; i++) word += cmd[i];
    } else if (ch === '"') {
      word ??= '';
      for (i++; i < cmd.length && cmd[i] !== '"'; i++) {
        if ((cmd[i] === '\\' || cmd[i] === '`') && (cmd[i + 1] === '"' || (cmd[i] === '\\' && cmd[i + 1] === '\\'))) i++;
        word += cmd[i];
      }
    } else if (ch === '\\' && i + 1 < cmd.length && cmd[i + 1] !== '\n' && /[\s"'|;&()]/.test(cmd[i + 1])) {
      word = (word ?? '') + cmd[++i];
    } else if (SEPARATORS.has(ch)) {
      endStatement();
    } else if (ch === ' ' || ch === '\t' || ch === '\r') {
      endWord();
    } else {
      word = (word ?? '') + ch;
    }
  }
  endStatement();
  return statements;
}

const baseName = (t) => t.replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.exe$/, '');
const isGit = (t) => baseName(t) === 'git';
const normPath = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
const isHooksPathKey = (t) => t.toLowerCase() === 'core.hookspath';

/** Tokens after the subcommand with message/file values removed; short clusters keep their letters before the value. */
function cleanArgs(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i];
    if (VALUE_LONG.has(t)) { i++; continue; }
    if (t.startsWith('--message=') || t.startsWith('--file=')) continue;
    if (/^-[A-Za-z]+$/.test(t)) {
      let kept = '-';
      let takesNext = false;
      for (let k = 1; k < t.length; k++) {
        if (VALUE_SHORT.has(t[k])) { takesNext = k === t.length - 1; break; }
        if (ATTACHED_SHORT.has(t[k])) break;
        kept += t[k];
      }
      if (takesNext) i++;
      if (kept.length > 1) out.push(kept);
      continue;
    }
    out.push(t);
  }
  return out;
}

const isNoVerifyLong = (t) => t.length >= '--no-ve'.length && '--no-verify'.startsWith(t) && t.startsWith('--no-ve');

function hooksPathChange(args, hooksPath) {
  const i = args.findIndex(isHooksPathKey);
  if (i === -1) return false;
  const before = args.slice(0, i);
  if (before.some((t) => UNSET_FLAGS.has(t)) || args.includes('unset')) return true;
  if (before.some((t) => READ_FLAGS.has(t))) return false;
  const value = args.slice(i + 1).find((t) => !t.startsWith('--'));
  if (value === undefined) return false; // a read
  return normPath(value) !== normPath(hooksPath);
}

function analyze(tokens, hooksPath) {
  const pre = [];
  let i = 0;
  while (i < tokens.length && !isGit(tokens[i])) pre.push(tokens[i++]);
  const gitStatement = i < tokens.length;
  let rest = [];
  let sub = null;
  let globalsBad = false;
  if (gitStatement) {
    i++;
    while (i < tokens.length && tokens[i].startsWith('-')) {
      const t = tokens[i];
      if (t === '-c' && i + 1 < tokens.length) {
        const [k, ...v] = tokens[i + 1].split('=');
        if (isHooksPathKey(k) && normPath(v.join('=')) !== normPath(hooksPath)) globalsBad = true;
        i += 2;
      } else if (t.startsWith('--config-env=') && isHooksPathKey(t.slice(13).split('=')[0])) {
        globalsBad = true; i++;
      } else if (t === '-C' || t === '--git-dir' || t === '--work-tree' || t === '--namespace') {
        i += 2;
      } else i++;
    }
    sub = tokens[i] ?? null;
    rest = tokens.slice(i + 1);
  }
  const args = sub === 'commit' || sub === 'push' ? cleanArgs(rest) : rest;
  const scan = [...pre, ...(gitStatement ? [tokens[tokens.indexOf(sub) ?? 0] ?? '', ...args] : [])].join(' ');
  if (/(?:^|[\s$:;])(?:env:)?HUSKY\s*=\s*0(?![\w.])/i.test(scan)
    || /env:HUSKY\s+['"]?0(?![\w.])/i.test(scan)
    || /SetEnvironmentVariable\(\s*HUSKY\s*,\s*0(?![\w.])/i.test(scan)) return 'HUSKY=0 turns the git hooks off.';
  if (globalsBad) return 'overriding core.hooksPath skips the repo\'s git hooks.';
  if (sub === 'commit' || sub === 'push') {
    for (const t of args) {
      if (isNoVerifyLong(t)) return '--no-verify skips the git hooks.';
      if (sub === 'commit' && /^-[A-Za-z]*n/.test(t) && !t.startsWith('--')) return '-n (--no-verify) skips the git hooks.';
    }
  }
  if (sub === 'config' && hooksPathChange(args, hooksPath)) return `changing core.hooksPath away from \`${hooksPath}\` skips the repo's git hooks.`;
  if (SHELLS.has(baseName(tokens[0] ?? ''))) {
    const k = tokens.findIndex((t) => SHELL_FLAGS.has(t.toLowerCase()));
    if (k !== -1 && tokens[k + 1]) {
      const nested = findBypass(tokens.slice(k + 1).join(' '), hooksPath);
      if (nested) return nested;
    }
  }
  return null;
}

function findBypass(command, hooksPath) {
  for (const tokens of tokenize(command)) {
    const why = analyze(tokens, hooksPath);
    if (why) return why;
  }
  return null;
}

/** Why `commandLine` bypasses the git hooks, as the deny text for the agent; null when it doesn't. */
export function bypassReason(commandLine, { hooksPath }) {
  if (typeof commandLine !== 'string') return null;
  const why = findBypass(commandLine, hooksPath);
  if (!why) return null;
  return `Blocked: ${why} Agents never bypass the repo's git hooks. If you are the owner and need this, run it yourself in your own terminal: ${commandLine.trim()}`;
}
