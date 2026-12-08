// G4: detects an agent's attempt to bypass the git hooks. Humans bypass in their own terminal (D9), so
// the reason hands them the exact command. The command is tokenized with POSIX and PowerShell quoting;
// message values (-m, -F) are dropped first, so a commit message that mentions --no-verify passes.

const SEPARATORS = new Set([';', '&', '|', '\n', '(', ')', '{', '}']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'pwsh', 'powershell', 'cmd']);
const SHELL_FLAG = /^(-[a-z]*c|-command|\/c)$/i;
const EVALS = new Set(['eval', 'iex', 'invoke-expression']);
// A word holds a substitution as MARK + its index in `subs` + MARK; the substitution's text is analyzed on its own.
const MARK = String.fromCharCode(1);
const SUB = new RegExp(`${MARK}([0-9]+)${MARK}`, 'g');
const hasSub = (t) => t.includes(MARK);
// The exact substitutions whose output can't carry a flag: git refuses ref names that start with "-", and
// no other option is allowed (`rev-parse --flags` and `--sq-quote` echo their arguments back).
// A ref starts with a letter, digit, _ or @ (`@{u}`): a leading `~` is tilde expansion, and `-` an option.
const REF = String.raw`[A-Za-z0-9_@][\w./@{}^~-]*`;
const SAFE_SUB = new RegExp(String.raw`^\s*git\s+(branch\s+--show-current|rev-parse\s+(--abbrev-ref\s+)?${REF}|symbolic-ref\s+(--short\s+)?HEAD|merge-base\s+${REF}\s+${REF})\s*$`);
const WRAPPERS = new Set(['env', 'export', 'sudo', 'nohup', 'command', 'exec', 'xargs', 'set', 'time', 'nice', 'builtin',
  'declare', 'typeset', 'readonly', 'local']);
const GIT_CONFIG_ENV = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\w+|VALUE_\w+)$/i;
const VALUE_SHORT = new Set(['m', 'F', 'C', 'c', 't']); // take the rest of the token, or the next token
const ATTACHED_SHORT = new Set(['u', 'S']); // take the rest of the token only
const VALUE_LONG = new Set(['--message', '--file']);
const READ_FLAGS = new Set(['--get', '--get-all', '--get-regexp', '--list', '-l', '--show-origin']);
const UNSET_FLAGS = new Set(['--unset', '--unset-all', '--remove-section', 'unset']);

/** The index just past the `)` that closes the `(` at `open`, skipping quoted text. */
function closeParen(cmd, open) {
  let depth = 0;
  for (let i = open; i < cmd.length; i++) {
    const ch = cmd[i];
    if (ch === "'" || ch === '"') {
      const end = cmd.indexOf(ch, i + 1);
      if (end === -1) return cmd.length;
      i = end;
    } else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return i + 1;
  }
  return cmd.length;
}

/**
 * Split into statements of unquoted words. A `$(...)`, or a backtick pair inside double quotes, becomes a
 * marker in its word and its text goes to `subs`. A statement read after a single `|` gets `piped = true`.
 */
function tokenize(cmd, subs = []) {
  const statements = [];
  let words = [];
  let word = null;
  let piped = false;
  const endWord = () => { if (word !== null) { words.push(word); word = null; } };
  const endStatement = (nextPiped = false) => {
    endWord();
    if (words.length) { words.piped = piped; statements.push(words); }
    words = [];
    piped = nextPiped;
  };
  const substitute = (text) => { subs.push(text); return `${MARK}${subs.length - 1}${MARK}`; };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (ch === '$' && cmd[i + 1] === '(') {
      const end = closeParen(cmd, i + 1);
      word = (word ?? '') + substitute(cmd.slice(i + 2, end - 1));
      i = end - 1;
    } else if (ch === "'") {
      word ??= '';
      for (i++; i < cmd.length && cmd[i] !== "'"; i++) word += cmd[i];
    } else if (ch === '"') {
      word ??= '';
      for (i++; i < cmd.length && cmd[i] !== '"'; i++) {
        if (cmd[i] === '$' && cmd[i + 1] === '(') {
          const end = closeParen(cmd, i + 1);
          word += substitute(cmd.slice(i + 2, end - 1));
          i = end - 1;
          continue;
        }
        const tick = cmd[i] === '`' ? cmd.indexOf('`', i + 1) : -1;
        if (tick !== -1 && tick < cmd.indexOf('"', i + 1)) {
          word += substitute(cmd.slice(i + 1, tick));
          i = tick;
          continue;
        }
        if ((cmd[i] === '\\' || cmd[i] === '`') && (cmd[i + 1] === '"' || (cmd[i] === '\\' && cmd[i + 1] === '\\'))) i++;
        word += cmd[i];
      }
    } else if ((ch === '\\' || ch === '`' || ch === '^') && /^\r?\n/.test(cmd.slice(i + 1, i + 3))) {
      i += cmd[i + 1] === '\r' ? 2 : 1; // line continuation (POSIX backslash, PowerShell backtick, cmd caret)
    } else if (ch === '`' || ch === '^' || (ch === '$' && (cmd[i + 1] === "'" || cmd[i + 1] === '"'))) {
      // PowerShell/cmd escape, bash substitution or ANSI-C quote: dropping it leaves the word the shell sees
    } else if (ch === '\\' && i + 1 < cmd.length) {
      word = (word ?? '') + cmd[++i]; // unquoted \X is the literal X
    } else if (ch === '|') {
      if (cmd[i + 1] === '|') { i++; endStatement(); } else endStatement(true);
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
  if (args.some((t) => UNSET_FLAGS.has(t))) return true;
  if (before.some((t) => READ_FLAGS.has(t))) return false;
  const value = args.slice(i + 1).find((t) => !t.startsWith('--'));
  if (value === undefined) return false; // a read
  return normPath(value) !== normPath(hooksPath);
}

/** The bypass reason of an alias value: `!cmd` is a shell command, anything else runs as `git <value>`. */
function aliasReason(value, hooksPath) {
  if (typeof value !== 'string' || value === '') return null;
  return findBypass(value.startsWith('!') ? value.slice(1) : `git ${value}`, hooksPath);
}

/** `git config alias.<name> <value>` whose value skips hooks. */
function aliasBypass(args, hooksPath) {
  const i = args.findIndex((t) => /^alias\./i.test(t));
  return i === -1 ? null : aliasReason(args[i + 1], hooksPath);
}

/** [name, value] of every environment assignment in the statement's leading (assignment) position. */
function leadingAssignments(tokens) {
  const head = tokens[0]?.toLowerCase();
  if (head === 'setx' && tokens[1]) return [[tokens[1], tokens[2] ?? '']];
  if (['set-item', 'si', 'new-item', 'set-content'].includes(head)) {
    const lower = tokens.map((t) => t.toLowerCase());
    const nameAt = lower.indexOf('-name');
    const valueAt = lower.indexOf('-value');
    if (nameAt !== -1 && lower.some((t) => /^env:[\\/]*$/.test(t))) {
      return [[tokens[nameAt + 1] ?? '', valueAt !== -1 ? tokens[valueAt + 1] ?? '' : '']];
    }
    const k = tokens.findIndex((t) => /^env:[\\/]*\w+$/i.test(t));
    if (k === -1) return [];
    return [[tokens[k].replace(/^env:[\\/]*/i, ''), tokens.slice(k + 1).find((t) => !/^-value$/i.test(t)) ?? '']];
  }
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const m = /^(?:\$env:)?([A-Za-z_]\w*)=(.*)$/.exec(t);
    if (m) { out.push([m[1], m[2]]); continue; }
    const ps = /^\$env:(\w+)$/i.exec(t);
    if (ps && tokens[i + 1] === '=') { out.push([ps[1], tokens[i + 2] ?? '']); i += 2; continue; }
    if (ps && /^=/.test(tokens[i + 1] ?? '')) { out.push([ps[1], tokens[i + 1].slice(1)]); i++; continue; }
    if (WRAPPERS.has(baseName(t))) continue;
    if (t.startsWith('-')) { if (t === '-u') i++; continue; }
    break;
  }
  return out;
}

// Builtins that keep an assignment for later commands in the same shell.
const PERSIST = new Set(['export', 'set', 'setx', 'declare', 'typeset', 'readonly', 'local', 'set-item', 'si', 'new-item', 'set-content', 'set-variable']);
const LOADER = /(^|\s)(--import|--require|-r|--loader|--experimental-loader)(=|\s|$)/;
export const nodeOptionsLoads = (name, value) => /^NODE_OPTIONS$/i.test(name) && LOADER.test(value);
const NODE_OPTIONS_WHY = 'NODE_OPTIONS with --import, --require or --loader runs code inside the git hooks, which can skip them.';

export const envReason = (name, value) => {
  if (/^(HUSKY|AGENT_DOCS_TEST_THROW)$/i.test(name) && hasSub(value)) {
    return `a command substitution sets ${name}, which can turn the git hooks off.`;
  }
  if (/^HUSKY$/i.test(name) && value === '0') return 'HUSKY=0 turns the git hooks off.';
  // the kit's test-only switch makes every entry script fail open, which skips the hooks the same way
  if (/^AGENT_DOCS_TEST_THROW$/i.test(name) && value === '1') return 'AGENT_DOCS_TEST_THROW=1 makes the kit checks fail open, which skips the git hooks.';
  if (GIT_CONFIG_ENV.test(name)) return `setting ${name} overrides git config, including core.hooksPath.`;
  return null;
};

/** Reads `-c`/`--config-env` globals after `git`; returns the index of the subcommand and a reason if one bypasses. */
function gitGlobals(tokens, start, hooksPath) {
  let i = start;
  let why = null;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    const t = tokens[i];
    if (t === '-c' && i + 1 < tokens.length) {
      const [k, ...v] = tokens[i + 1].split('=');
      const value = v.join('=');
      if (isHooksPathKey(k) && normPath(value) !== normPath(hooksPath)) why = 'overriding core.hooksPath skips the repo\'s git hooks.';
      else if (/^alias\./i.test(k)) why = aliasReason(value, hooksPath);
      i += 2;
    } else if (t.startsWith('--config-env=') && isHooksPathKey(t.slice(13).split('=')[0])) {
      why = 'overriding core.hooksPath skips the repo\'s git hooks.'; i++;
    } else if (t === '-C' || t === '--git-dir' || t === '--work-tree' || t === '--namespace') {
      i += 2;
    } else i++;
  }
  return { sub: i, why };
}

function analyze(tokens, hooksPath, subs) {
  // A NODE_OPTIONS preload runs code inside the kit's hooks if anything under it runs git. It is allowed
  // only for a statement whose command is `node` itself (`NODE_OPTIONS='--import tsx' node x.ts`).
  const command = tokens.find((t) => !/^(?:\$env:)?[A-Za-z_]\w*=/.test(t) && !WRAPPERS.has(baseName(t)) && !t.startsWith('-'));
  const persists = tokens.some((t) => PERSIST.has(t.toLowerCase())) || /^\$env:/i.test(tokens[0] ?? '');
  const plainNode = command !== undefined && baseName(command) === 'node' && !tokens.some(isGit) && !persists;
  for (const [name, value] of leadingAssignments(tokens)) {
    if (nodeOptionsLoads(name, value) && !plainNode) return NODE_OPTIONS_WHY;
  }
  for (const [name, value] of leadingAssignments(tokens)) {
    const why = envReason(name, value);
    if (why) return why;
  }
  const g = tokens.findIndex(isGit);
  if (g !== -1) {
    const { sub: s, why } = gitGlobals(tokens, g + 1, hooksPath);
    if (why) return why;
    const sub = tokens[s] ?? null;
    const rest = tokens.slice(s + 1);
    const args = sub === 'commit' || sub === 'push' ? cleanArgs(rest) : rest;
    // A launcher (cross-env, timeout 5 env, ...) can put the assignment anywhere before git.
    for (const t of [...tokens.slice(0, g), ...args]) {
      const m = /^(?:\$env:)?([A-Za-z_]\w*)=(.*)$/.exec(t);
      if (m && nodeOptionsLoads(m[1], m[2])) return NODE_OPTIONS_WHY;
      const why = m && envReason(m[1], m[2]);
      if (why) return why;
    }
    if (sub === 'commit' || sub === 'push') {
      for (const t of args) {
        for (const [, n] of t.matchAll(SUB)) {
          if (!SAFE_SUB.test(subs[n])) return `a command substitution in git ${sub}'s arguments hides them from the guard.`;
        }
        if (isNoVerifyLong(t)) return '--no-verify skips the git hooks.';
        if (sub === 'commit' && /^-[A-Za-z]*n/.test(t) && !t.startsWith('--')) return '-n (--no-verify) skips the git hooks.';
      }
    }
    if (sub === 'config') {
      if (hooksPathChange(args, hooksPath)) return `changing core.hooksPath away from \`${hooksPath}\` skips the repo's git hooks.`;
      const alias = aliasBypass(args, hooksPath);
      if (alias) return alias;
    }
  }
  // eval/iex run their arguments as a command; markers go back to `$(...)` so the inner pass sees them.
  const ev = tokens.findIndex((t) => EVALS.has(baseName(t)));
  if (ev !== -1 && tokens[ev + 1]) {
    const inner = tokens.slice(ev + 1).join(' ').replace(SUB, (_, n) => `$(${subs[n]})`);
    const why = findBypass(inner, hooksPath);
    if (why) return why;
  }
  // A nested shell (`bash -c '...'`, `pwsh -Command ...`) anywhere in the statement, behind any wrapper.
  const sh = tokens.findIndex((t) => SHELLS.has(baseName(t)));
  if (sh !== -1) {
    const k = tokens.findIndex((t, idx) => idx > sh && SHELL_FLAG.test(t));
    if (k !== -1 && tokens[k + 1]) return findBypass(tokens.slice(k + 1).join(' '), hooksPath);
  }
  return null;
}

// `[Environment]::SetEnvironmentVariable('HUSKY','0')` at the start of a statement; the tokenizer splits on `(`.
const SET_ENV_CALL = /\[(?:System\.)?Environment\]::SetEnvironmentVariable\(\s*['"]?(\w+)['"]?\s*,\s*['"]?([^'",)]*)/gi;

function findBypass(command, hooksPath) {
  for (const m of command.matchAll(SET_ENV_CALL)) {
    if (nodeOptionsLoads(m[1], m[2])) return NODE_OPTIONS_WHY;
    const why = envReason(m[1], m[2].trim());
    if (why) return why;
  }
  const subs = [];
  const statements = tokenize(command, subs);
  for (const [k, tokens] of statements.entries()) {
    const why = analyze(tokens, hooksPath, subs);
    if (why) return why;
    // `... | sh` or `... | iex` runs what the earlier statements print: read each of their words as a command.
    const head = baseName(tokens[0]);
    if (tokens.piped && (EVALS.has(head) || (SHELLS.has(head) && !tokens.some((t) => SHELL_FLAG.test(t))))) {
      for (const word of statements.slice(0, k).flat()) {
        const inner = findBypass(word, hooksPath);
        if (inner) return inner;
      }
    }
  }
  for (const text of subs) {
    const why = findBypass(text, hooksPath);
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
