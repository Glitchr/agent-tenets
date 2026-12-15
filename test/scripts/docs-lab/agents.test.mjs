import '../../kit/testkit.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentCommand, agyIsolationFor, claudeFlagsJson, finalResult, trialStatus } from '../../../scripts/docs-lab/lib/agents.mjs';

const AGY = (n) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'agy', n), 'utf8');
const RESULT_OK = '{"type":"result","subtype":"success","is_error":false,"result":"all done"}';

test('claudeFlagsJson blocks reads and writes outside the working directory', () => {
  assert.equal(claudeFlagsJson(), '{"permissions":{"blockReadsOutsideWorkingDirectories":true,"blockWritesOutsideWorkingDirectories":true}}');
});

test('agentCommand claude: exact args and env, never --bare', () => {
  const c = agentCommand('claude', { model: 'm-1', effort: 'medium', tools: ['Read', 'Edit', 'Write', 'Glob', 'Grep'], flagsFile: '/f.json', claudeConfig: '/cfg', noClaudeaiMcp: true });
  assert.equal(c.file, 'claude');
  assert.deepEqual(c.args, ['-p', '--setting-sources', 'project,local', '--strict-mcp-config', '--settings', '/f.json', '--tools', 'Read,Edit,Write,Glob,Grep',
    '--permission-mode', 'acceptEdits', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--model', 'm-1', '--effort', 'medium']);
  assert.deepEqual(c.env, { CLAUDE_CONFIG_DIR: '/cfg', ENABLE_CLAUDEAI_MCP_SERVERS: 'false' });
  assert.equal(c.args.includes('--bare'), false);
  assert.deepEqual(agentCommand('claude', { model: 'm-1', effort: 'medium', flagsFile: '/f.json', claudeConfig: '/cfg' }).env, { CLAUDE_CONFIG_DIR: '/cfg' });
});

test('agentCommand agy: sandbox, accept-edits, commands allowed by a settings rule, optional model, isolation args and env; -p is last, the prompt goes in argv', () => {
  const c = agentCommand('agy', { model: null });
  assert.equal(c.file, 'agy');
  assert.deepEqual(c.args, ['--mode', 'accept-edits', '--sandbox', '--output-format', 'stream-json', '--settings', '{"allowNonWorkspaceAccess":false,"permissions":{"allow":["command(*)"]}}', '-p']);
  assert.equal(c.promptVia, 'arg');
  assert.deepEqual(c.env, {});
  const d = agentCommand('agy', { model: 'g-1', agyIsolation: { args: ['--x', 'y'], env: { HOME_X: '/h' } } });
  assert.ok(d.args.includes('--sandbox') && d.args.includes('--mode') && d.args.includes('accept-edits') && !d.args.includes('--dangerously-skip-permissions'));
  assert.deepEqual(d.args.slice(-5), ['--model', 'g-1', '--x', 'y', '-p']);
  assert.deepEqual(d.env, { HOME_X: '/h' });
  assert.equal(agentCommand('agy', { model: 'g-1', agentCmd: '/fake.mjs' }).promptVia, 'arg');
  assert.equal(agentCommand('claude', { model: 'm', flagsFile: '/f.json' }).promptVia, 'stdin');
});

test('agyIsolationFor: a profile redirect built from agyHome, null without one', () => {
  assert.equal(agyIsolationFor(undefined), null);
  assert.equal(agyIsolationFor(null), null);
  assert.deepEqual(agyIsolationFor('/lab/agy-home'), { env: { USERPROFILE: '/lab/agy-home', HOME: '/lab/agy-home' }, args: [] });
  const c = agentCommand('agy', { model: null, agyIsolation: agyIsolationFor('/lab/agy-home') });
  assert.equal(c.env.USERPROFILE, '/lab/agy-home');
  assert.equal(c.args.at(-1), '-p');
});

test('agentCommand with agentCmd runs the fake through node with the same env', () => {
  const c = agentCommand('claude', { model: 'm', claudeConfig: '/cfg', agentCmd: '/fake.mjs' });
  assert.equal(c.file, process.execPath);
  assert.deepEqual(c.args, ['/fake.mjs', 'claude']);
  assert.equal(c.env.CLAUDE_CONFIG_DIR, '/cfg');
});

test('finalResult takes only the last result event, whatever the field order', () => {
  const out = [
    'not json at all',
    '{"type":"user","message":{"content":[{"type":"tool_result","is_error":true,"content":"x"}]}}',
    '{"is_error":false,"result":"first","subtype":"success","type":"result"}',
    RESULT_OK,
    '',
  ].join('\n');
  assert.deepEqual(finalResult('claude', out), { found: true, isError: false, text: 'all done' });
  assert.equal(finalResult('claude', '{"type":"system"}\n').found, false);
  assert.equal(finalResult('claude', '').found, false);
  assert.equal(finalResult('claude', '{"type":"result","subtype":"success","is_error":true,"result":"no"}').isError, true);
  assert.equal(finalResult('claude', '{"type":"result","subtype":"error_max_turns","is_error":false}').isError, true);
  assert.equal(finalResult('agy', RESULT_OK).found, false); // agy has its own shape
});

const ok = { code: 0, timedOut: false, stderr: '', stdout: RESULT_OK };
test('trialStatus classifies by exit, timeout, result and stderr only', () => {
  assert.equal(trialStatus('claude', ok), 'completed');
  assert.equal(trialStatus('claude', { ...ok, timedOut: true }), 'errored');
  assert.equal(trialStatus('claude', { ...ok, code: 1 }), 'errored');
  assert.equal(trialStatus('claude', { ...ok, code: null }), 'errored');
  assert.equal(trialStatus('claude', { ...ok, stdout: '' }), 'errored');
  assert.equal(trialStatus('claude', { ...ok, stdout: '{"type":"result","subtype":"success","is_error":true,"result":"x"}' }), 'errored');
  assert.equal(trialStatus('claude', { ...ok, stderr: 'Error: Please run /login' }), 'errored');
  assert.equal(trialStatus('claude', { ...ok, stderr: 'API rate limit hit' }), 'errored');
  // the pattern never looks at the transcript or the agent's own summary
  const summary = '{"type":"result","subtype":"success","is_error":false,"result":"The Unauthorized handler now logs"}';
  assert.equal(trialStatus('claude', { ...ok, stdout: `{"type":"user","content":"Unauthorized"}\n${summary}` }), 'completed');
});

test('finalResult agy: a SUCCESS result completes even without Claude-only fields; an ERROR result errors', () => {
  assert.deepEqual(finalResult('agy', AGY('success.jsonl')), { found: true, isError: false, text: 'pong\n' });
  const bad = finalResult('agy', AGY('error-model.jsonl'));
  assert.equal(bad.found, true); assert.equal(bad.isError, true);
  assert.equal(finalResult('agy', AGY('shell.jsonl')).isError, false); // a denied tool call is not a failed run
  assert.equal(finalResult('agy', AGY('read-inside.jsonl').split('\n').filter((l) => !l.includes('"result"')).join('\n')).found, false);
});

test('trialStatus agy: success completes, an invalid-model run errors', () => {
  const r = (stdout, code = 0) => ({ code, timedOut: false, stderr: '', stdout });
  assert.equal(trialStatus('agy', r(AGY('success.jsonl'))), 'completed');
  assert.equal(trialStatus('agy', r(AGY('error-model.jsonl'), 1)), 'errored');
  assert.equal(trialStatus('agy', r(AGY('error-model.jsonl'), 0)), 'errored');
});
