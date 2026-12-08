// Normalizes the PreToolUse payloads of Claude Code and Antigravity (agy) into one Call, and formats
// the answer in the caller's own shape. Pure: no file access.

const CLAUDE_SHELL = new Set(['Bash', 'PowerShell']);
const str = (v) => (typeof v === 'string' ? v : undefined);

/** Replace the first occurrence of `target`, or every one with `all`; null when `target` isn't there. */
function replaceIn(text, target, replacement, { all = false, unique = false } = {}) {
  if (typeof target !== 'string' || typeof replacement !== 'string') return null;
  if (target === '') return text === '' ? replacement : null;
  const at = text.indexOf(target);
  if (at === -1) return null;
  if (all) return text.split(target).join(replacement);
  if (unique && text.indexOf(target, at + 1) !== -1) return null; // Claude's Edit refuses an ambiguous target
  return text.slice(0, at) + replacement + text.slice(at + target.length);
}

function claudeCall(input) {
  const a = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  const name = input.tool_name;
  if (name === 'Write') return { caller: 'claude', kind: 'write', path: str(a.file_path), apply: () => str(a.content) ?? null };
  if (name === 'Edit') {
    return {
      caller: 'claude', kind: 'edit', path: str(a.file_path),
      apply: (before) => replaceIn(before, a.old_string, a.new_string, { all: a.replace_all === true, unique: true }),
    };
  }
  if (CLAUDE_SHELL.has(name)) return { caller: 'claude', kind: 'shell', command: str(a.command) };
  return { caller: 'claude', kind: 'other' };
}

function agyEdits(a) {
  if (Array.isArray(a.Edits)) return a.Edits.map((e) => [e?.Target, e?.Replacement]);
  return [[a.Target, a.Replacement]];
}

/** Apply the edits in order; `visit(textBefore, target)` runs before each one. Null when a target is missing. */
function walkEdits(a, before, visit) {
  let text = before;
  for (const [target, replacement] of agyEdits(a)) {
    if (typeof target === 'string' && target !== '') visit(text, target);
    text = replaceIn(text, target, replacement);
    if (text === null) return null;
  }
  return text;
}

function agyCall(input) {
  const a = input.toolCall.args && typeof input.toolCall.args === 'object' ? input.toolCall.args : {};
  const name = input.toolCall.name;
  if (name === 'write_file') return { caller: 'agy', kind: 'write', path: str(a.Path), apply: () => str(a.Content) ?? null };
  if (name === 'edit_file') {
    return {
      caller: 'agy', kind: 'edit', path: str(a.Path),
      apply: (before) => walkEdits(a, before, () => {}),
      // agy's behaviour for a Target that occurs twice was never measured, so a caller can ask.
      ambiguous: (before) => {
        let seen = false;
        walkEdits(a, before, (text, target) => { if (text.split(target).length > 2) seen = true; });
        return seen;
      },
    };
  }
  if (name === 'run_command') return { caller: 'agy', kind: 'shell', command: str(a.CommandLine) };
  return { caller: 'agy', kind: 'other' };
}

/** `Call` for a hook payload, or null when it is neither caller's shape. */
export function parseCall(input) {
  if (!input || typeof input !== 'object') return null;
  if (typeof input.tool_name === 'string') return claudeCall(input);
  if (input.toolCall && typeof input.toolCall === 'object' && typeof input.toolCall.name === 'string') return agyCall(input);
  return null;
}

/** The caller's stdout for a deny (`reason`) or an allow (`null`). Claude's allow is empty output. */
export function formatDecision(caller, reason) {
  if (caller === 'claude') {
    if (reason === null) return '';
    return JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
    });
  }
  return JSON.stringify(reason === null ? { decision: 'allow' } : { decision: 'deny', reason });
}
