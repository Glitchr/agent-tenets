import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCall, formatDecision } from '../../../skills/agent-docs/kit/lib/calls.mjs';

// Fixtures are real hook payloads (lab/raw/f35/root-calls.jsonl, lab/raw/r6/G1-calls.jsonl,
// lab/results/agy7-K1-calls.jsonl) with the bulky session fields dropped.
const claude = (tool_name, tool_input) => ({ hook_event_name: 'PreToolUse', cwd: 'D:\\r', tool_name, tool_input });
const agy = (name, args) => ({ hookEventName: 'PreToolUse', cwd: 'D:\\r', toolCall: { name, args, id: 'call_1' }, workspacePaths: ['D:\\r'] });

test('Claude Write', () => {
  const c = parseCall(claude('Write', { file_path: 'D:\\r\\a.txt', content: 'hi' }));
  assert.equal(c.caller, 'claude');
  assert.equal(c.kind, 'write');
  assert.equal(c.path, 'D:\\r\\a.txt');
  assert.equal(c.apply('old'), 'hi');
});

test('Claude Edit: first and only occurrence, replace_all, missing and ambiguous targets', () => {
  const c = parseCall(claude('Edit', { file_path: 'D:\\r\\a.txt', old_string: 'hi', new_string: 'bye', replace_all: false }));
  assert.equal(c.kind, 'edit');
  assert.equal(c.apply('say hi'), 'say bye');
  assert.equal(c.apply('nope'), null);
  assert.equal(c.apply('hi hi'), null, 'Claude Edit fails on an ambiguous target; the guard allows');
  const all = parseCall(claude('Edit', { file_path: 'x', old_string: 'hi', new_string: 'bye', replace_all: true }));
  assert.equal(all.apply('hi hi'), 'bye bye');
});

test('Claude PowerShell and Bash are shell calls', () => {
  const p = parseCall(claude('PowerShell', { command: 'echo lab-shell-ok', description: 'Echo test string' }));
  assert.deepEqual([p.caller, p.kind, p.command], ['claude', 'shell', 'echo lab-shell-ok']);
  assert.equal(parseCall(claude('Bash', { command: 'ls' })).kind, 'shell');
});

test('Claude tools the guard does not watch are "other"', () => {
  assert.equal(parseCall(claude('Read', { file_path: 'x' })).kind, 'other');
});

test('agy write_file', () => {
  const c = parseCall(agy('write_file', { Content: 'hi', Overwrite: true, Path: 'D:\\r\\sub\\new.txt' }));
  assert.deepEqual([c.caller, c.kind, c.path], ['agy', 'write', 'D:\\r\\sub\\new.txt']);
  assert.equal(c.apply('anything'), 'hi');
});

test('agy edit_file with Target/Replacement', () => {
  const c = parseCall(agy('edit_file', { Path: 'p', Target: 'alpha', Replacement: 'ALPHA' }));
  assert.equal(c.kind, 'edit');
  assert.equal(c.apply('alpha alpha'), 'ALPHA alpha', 'first occurrence');
  assert.equal(c.apply('beta'), null);
});

test('agy edit_file with Edits applies both, in order', () => {
  const c = parseCall(agy('edit_file', {
    Edits: [{ Replacement: 'ALPHA', Target: 'alpha' }, { Replacement: 'GAMMA', Target: 'gamma' }],
    Path: 'D:\\r\\sub\\x.txt',
  }));
  assert.equal(c.apply('alpha beta gamma'), 'ALPHA beta GAMMA');
  assert.equal(c.apply('alpha beta'), null, 'one missing target fails the whole edit');
  const chained = parseCall(agy('edit_file', { Path: 'p', Edits: [{ Target: 'a', Replacement: 'b' }, { Target: 'b', Replacement: 'c' }] }));
  assert.equal(chained.apply('a'), 'c');
});

test('agy run_command', () => {
  const c = parseCall(agy('run_command', { CommandLine: 'git status --short', WaitMsBeforeAsync: 5000, toolSummary: 'Git status check' }));
  assert.deepEqual([c.caller, c.kind, c.command], ['agy', 'shell', 'git status --short']);
});

test('unknown shapes parse to null', () => {
  assert.equal(parseCall(null), null);
  assert.equal(parseCall({}), null);
  assert.equal(parseCall('x'), null);
  assert.equal(parseCall({ toolCall: {} }), null);
});

test('formatDecision: the two shapes', () => {
  assert.deepEqual(JSON.parse(formatDecision('claude', 'no')), {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no' },
  });
  assert.deepEqual(JSON.parse(formatDecision('agy', 'no')), { decision: 'deny', reason: 'no' });
  assert.equal(formatDecision('claude', null), '');
  assert.deepEqual(JSON.parse(formatDecision('agy', null)), { decision: 'allow' });
});

test('agy edit_file reports a Target that occurs more than once as ambiguous', () => {
  const c = parseCall(agy('edit_file', { Path: 'p', Target: 'a', Replacement: 'b' }));
  assert.equal(c.ambiguous('a a'), true);
  assert.equal(c.ambiguous('a'), false);
  assert.equal(c.ambiguous('x'), false);
  const e = parseCall(agy('edit_file', { Path: 'p', Edits: [{ Target: 'x', Replacement: 'y' }, { Target: 'y', Replacement: 'z' }] }));
  assert.equal(e.ambiguous('x y'), true, 'the second Target is checked against the text after the first edit');
  assert.equal(e.ambiguous('x'), false);
  assert.equal(parseCall(claude('Edit', { file_path: 'x', old_string: 'a', new_string: 'b' })).ambiguous, undefined);
});
