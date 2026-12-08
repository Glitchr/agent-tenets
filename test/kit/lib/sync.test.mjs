import '../testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, cleanup } from '../testkit.mjs';
import { git, workingFiles, indexModes } from '../../../skills/agent-docs/kit/lib/git.mjs';
import { readText } from '../../../skills/agent-docs/kit/lib/fsio.mjs';
import { parseConfig, DEFAULT_CONFIG } from '../../../skills/agent-docs/kit/lib/config.mjs';
import { planSync, applySync } from '../../../skills/agent-docs/kit/lib/sync.mjs';
import { ownedView } from '../../../skills/agent-docs/kit/lib/ownership.mjs';
import { docsRulesBlock, gitHookLines } from '../../../skills/agent-docs/kit/lib/generate.mjs';
import { normalizeEol } from '../../../skills/agent-docs/kit/lib/text.mjs';
import { SyncError } from '../../../skills/agent-docs/kit/lib/errors.mjs';

after(cleanup);
const HUB = '# Hub\n';
const cfgFor = (o = {}) => parseConfig(JSON.stringify(o));
function plan(root, config = DEFAULT_CONFIG) {
  const files = workingFiles(root);
  return planSync({ root, config, files, read: (r) => readText(root, r), modes: indexModes(root, files) });
}
function sync(root, config) { const p = plan(root, config); applySync(root, p); return p; }
const put = (root, rel, text) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const marked = (t) => t.split('\n').filter((l) => l.endsWith('# agent-docs'));

test('husky repo: foreign lines, settings and hooks preserved; sync is idempotent', () => {
  const settings = JSON.stringify({
    enabledPlugins: { x: true },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'sh block-raw-db-push.sh' }] }] },
  }, null, 2);
  const root = makeRepo({ 'AGENTS.md': HUB, 'supabase/AGENTS.md': '# s\n', '.husky/pre-push': 'npm test\n', '.claude/settings.json': settings }, { husky: true });
  sync(root);
  const pp = readText(root, '.husky/pre-push');
  assert.equal(pp, `npm test\n${gitHookLines('full')['pre-push']}\n`);
  const s = JSON.parse(readText(root, '.claude/settings.json'));
  assert.deepEqual(s.enabledPlugins, { x: true });
  assert.equal(s.hooks.PreToolUse.length, 2);
  assert.match(s.hooks.PreToolUse[0].hooks[0].command, /block-raw-db-push/);
  assert.equal(s.hooks.PreToolUse[1].matcher, 'Write|Edit|Bash|PowerShell');
  assert.equal(s.hooks.SessionStart.length, 1);
  assert.match(s.hooks.SessionStart[0].hooks[0].command, /version-notice/);
  assert.deepEqual(s.claudeMdExcludes, ['**/node_modules/**', '**/vendor/**', '**/dist/**', '**/.venv/**']);
  const hooks = JSON.parse(readText(root, '.agents/hooks.json'));
  assert.deepEqual(hooks['agent-docs-nested'].PreToolUse[0].hooks[0].command, 'node kit/nested-agents.mjs supabase');
  assert.equal(hooks['agent-docs-guard'].PreToolUse[0].hooks[0].command, 'node kit/guard.mjs');
  assert.ok(readText(root, '.claude/rules/supabase.md'));
  assert.match(readText(root, 'AGENTS.md'), /agent-docs:begin/);
  const again = plan(root);
  assert.deepEqual(again.writes, []);
  assert.deepEqual(again.deletes, []);
});

test('the Claude guard and version-notice hooks carry a 10 s timeout, also when upgrading an entry without one', () => {
  const old = {
    PreToolUse: [{ matcher: 'Write|Edit|Bash|PowerShell', hooks: [{ type: 'command', command: 'node "${CLAUDE_PROJECT_DIR}/.agents/kit/guard.mjs"' }] }],
    SessionStart: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PROJECT_DIR}/.agents/kit/agent-docs.mjs" version-notice' }] }],
  };
  const root = makeRepo({ 'AGENTS.md': HUB, '.claude/settings.json': JSON.stringify({ hooks: old }, null, 2) });
  sync(root);
  const s = JSON.parse(readText(root, '.claude/settings.json'));
  assert.equal(s.hooks.PreToolUse.length, 1);
  assert.equal(s.hooks.PreToolUse[0].hooks[0].timeout, 10);
  assert.equal(s.hooks.SessionStart.length, 1);
  assert.equal(s.hooks.SessionStart[0].hooks[0].timeout, 10);
});

test('husky full: creates pre-commit line and commit-msg, each ending with its marked line', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, '.husky/pre-push': 'npm test\n' }, { husky: true });
  sync(root);
  const lines = gitHookLines('full');
  for (const name of ['pre-commit', 'commit-msg', 'pre-push']) {
    assert.ok(readText(root, `.husky/${name}`).endsWith(lines[name] + '\n'), name);
  }
  assert.equal(readText(root, '.githooks/pre-commit'), null);
});

test('non-husky: .githooks created, gitattributes pair once, mode planned, husky move cleans up', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, README: 'x\n' });
  const p = sync(root);
  const pc = readText(root, '.githooks/pre-commit');
  assert.ok(pc.startsWith('#!/bin/sh\nset -e\n'));
  assert.equal(marked(pc).length, 1);
  assert.deepEqual(p.modes, []);
  assert.equal(readText(root, '.gitattributes'), '# agent-docs\n.githooks/* text eol=lf\n');
  assert.match(readText(root, 'AGENTS.md'), /core\.hooksPath \.githooks/);
  assert.deepEqual(plan(root).writes, []);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'sync']);
  const p2 = plan(root);
  assert.deepEqual(p2.writes, []);
  assert.ok(p2.modes.some((m) => m.rel === '.githooks/pre-commit' && m.mode === '100755'));
  // move to husky
  put(root, '.husky/pre-commit', '#!/bin/sh\n');
  sync(root);
  assert.deepEqual(marked(readText(root, '.githooks/pre-commit')), []);
  assert.equal(readText(root, '.gitattributes').trim(), '');
  assert.match(readText(root, '.husky/pre-commit'), /# agent-docs\n$/);
  assert.doesNotMatch(readText(root, 'AGENTS.md'), /core\.hooksPath \.githooks/);
  assert.deepEqual(plan(root).writes, []);
});

test('modes: none planned for an unmarked tracked .githooks file, nor in a husky repo', () => {
  const a = makeRepo({ 'AGENTS.md': HUB, '.githooks/lib.sh': 'echo hi\n' });
  sync(a);
  git(a, ['add', '-A']);
  const pa = plan(a);
  assert.ok(!pa.modes.some((m) => m.rel === '.githooks/lib.sh'));
  assert.ok(pa.modes.some((m) => m.rel === '.githooks/pre-commit'));
  const b = makeRepo({ 'AGENTS.md': HUB, '.githooks/pre-commit': `x\n${gitHookLines('lite')['pre-commit']}\n` }, { husky: true });
  assert.deepEqual(plan(b).modes, []);
});

test('missing kit: the pre-commit line exits 1 when HEAD has the kit', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, '.agents/kit/agent-docs.mjs': '// stub\n' });
  sync(root);
  rmSync(join(root, '.agents/kit'), { recursive: true, force: true });
  const r = spawnSync('sh', ['.githooks/pre-commit'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /\/kit is missing|\.agents\/kit is missing/);
  const fresh = makeRepo({ 'AGENTS.md': HUB });
  sync(fresh);
  assert.equal(spawnSync('sh', ['.githooks/pre-commit'], { cwd: fresh, encoding: 'utf8' }).status, 0);
});

test('a new unstaged supabase/AGENTS.md gets its adapter', () => {
  const root = makeRepo({ 'AGENTS.md': HUB });
  put(root, 'supabase/AGENTS.md', '# s\n');
  sync(root);
  assert.ok(readText(root, '.claude/rules/supabase.md').includes('@../../supabase/AGENTS.md'));
});

test('profiles: lite touches only pre-commit; full to lite drops the other marked lines', () => {
  const lite = makeRepo({ 'AGENTS.md': HUB, '.husky/pre-push': 'npm test\n' }, { husky: true });
  sync(lite, cfgFor({ profile: 'lite' }));
  assert.equal(marked(readText(lite, '.husky/pre-commit')).length, 1);
  assert.equal(readText(lite, '.husky/pre-push'), 'npm test\n');
  assert.equal(readText(lite, '.husky/commit-msg'), null);
  const root = makeRepo({ 'AGENTS.md': HUB, '.husky/pre-push': 'npm test\n' }, { husky: true });
  sync(root);
  sync(root, cfgFor({ profile: 'lite' }));
  assert.equal(readText(root, '.husky/pre-push'), 'npm test\n');
  assert.deepEqual(marked(readText(root, '.husky/commit-msg')), []);
  assert.equal(marked(readText(root, '.husky/pre-commit')).length, 1);
  assert.match(readText(root, 'AGENTS.md'), /existing docs it links/);
});

test('a hand-written adapter path without the marker is a SyncError', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, 'supabase/AGENTS.md': '# s\n', '.claude/rules/supabase.md': 'mine\n' });
  assert.throws(() => plan(root), (e) => e instanceof SyncError && /\.claude\/rules\/supabase\.md/.test(e.message) && /rerun `sync`/.test(e.message));
});

test('removing a directory rules file deletes its adapter and the nested hook', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, 'supabase/AGENTS.md': '# s\n', 'a/b/AGENTS.md': '# b\n' });
  sync(root);
  assert.match(readText(root, '.agents/hooks.json'), /nested-agents\.mjs a\/b supabase/);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 's']);
  git(root, ['rm', '-q', 'supabase/AGENTS.md']);
  const p = sync(root);
  assert.deepEqual(p.deletes, ['.claude/rules/supabase.md']);
  assert.match(readText(root, '.agents/hooks.json'), /nested-agents\.mjs a\/b"/);
  git(root, ['rm', '-q', 'a/b/AGENTS.md']);
  sync(root);
  const h = JSON.parse(readText(root, '.agents/hooks.json'));
  assert.equal(h['agent-docs-nested'], undefined);
  assert.ok(h['agent-docs-guard']);
  assert.equal(readText(root, '.claude/rules/a-b.md'), null);
});

test('invalid JSON in settings.json: SyncError, nothing written', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, '.claude/settings.json': '{"a":1,}' });
  assert.throws(() => plan(root), (e) => e instanceof SyncError && /not valid JSON/.test(e.message));
  assert.equal(readText(root, '.githooks/pre-commit'), null);
  const bad = makeRepo({ 'AGENTS.md': HUB, '.agents/hooks.json': '[1' });
  assert.throws(() => plan(bad), /not valid JSON/);
});

test('bad managed-block markers are a SyncError', () => {
  const root = makeRepo({ 'AGENTS.md': '<!-- agent-docs:begin -->\nx\n' });
  assert.throws(() => plan(root), (e) => e instanceof SyncError && /markers/.test(e.message));
});

test('CRLF hub with autocrlf: owned block matches after normalizing; second sync writes nothing', () => {
  const root = makeRepo({ 'AGENTS.md': '# Hub\r\n\r\nbody\r\n' }, { commit: false });
  git(root, ['config', 'core.autocrlf', 'true']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  sync(root);
  const hub = readText(root, 'AGENTS.md');
  assert.ok(hub.includes('\r\n'));
  assert.equal(ownedView('AGENTS.md', hub, DEFAULT_CONFIG, { husky: false }),
    normalizeEol(docsRulesBlock({ profile: 'full', githooks: true })));
  assert.deepEqual(plan(root).writes, []);
});

test('settings.json reindent plans no write; owned entry replaced, never duplicated', () => {
  const root = makeRepo({ 'AGENTS.md': HUB }, { husky: true });
  sync(root);
  const s = JSON.parse(readText(root, '.claude/settings.json'));
  writeFileSync(join(root, '.claude/settings.json'), JSON.stringify(s, null, 4));
  assert.deepEqual(plan(root).writes, []);
  s.hooks.PreToolUse[0].matcher = 'Write';
  writeFileSync(join(root, '.claude/settings.json'), JSON.stringify(s, null, 2));
  const p = sync(root);
  assert.deepEqual(p.writes.map((w) => w.rel), ['.claude/settings.json']);
  assert.equal(JSON.parse(readText(root, '.claude/settings.json')).hooks.PreToolUse.length, 1);
});

const exists = (root, rel) => readText(root, rel) !== null;
const kitGroup = { hooks: [{ type: 'command', command: 'node "${CLAUDE_PROJECT_DIR}/.agents/kit/guard.mjs"' }] };

test('tools: claude-code only writes no hooks.json and strips owned groups, keeping foreign ones', () => {
  const hooks = JSON.stringify({ mine: { a: 1 }, 'agent-docs-guard': { PreToolUse: [] } });
  const root = makeRepo({ 'AGENTS.md': HUB, 'supabase/AGENTS.md': '# s\n' });
  sync(root, cfgFor({ tools: ['claude-code'] }));
  assert.equal(exists(root, '.agents/hooks.json'), false);
  assert.ok(exists(root, '.claude/rules/supabase.md'));
  assert.ok(exists(root, '.claude/settings.json'));
  put(root, '.agents/hooks.json', hooks);
  sync(root, cfgFor({ tools: ['claude-code'] }));
  assert.deepEqual(JSON.parse(readText(root, '.agents/hooks.json')), { mine: { a: 1 } });
  assert.deepEqual(plan(root, cfgFor({ tools: ['claude-code'] })).writes, []);
});

test('tools: agy only writes no adapters, deletes marked ones, strips owned settings entries', () => {
  const settings = JSON.stringify({
    enabledPlugins: { x: true },
    claudeMdExcludes: ['**/node_modules/**', '**/mine/**'],
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'sh foreign.sh' }] }, kitGroup], SessionStart: [kitGroup] },
  }, null, 2);
  const root = makeRepo({ 'AGENTS.md': HUB, 'supabase/AGENTS.md': '# s\n', '.claude/settings.json': settings });
  put(root, '.claude/rules/supabase.md', '---\npaths:\n  - "supabase/**"\n---\n<!-- agent-docs:generated -->\n@../../supabase/AGENTS.md\n');
  const cfg = cfgFor({ tools: ['agy'] });
  const p = sync(root, cfg);
  assert.deepEqual(p.deletes, ['.claude/rules/supabase.md']);
  assert.equal(exists(root, '.claude/rules/supabase.md'), false);
  const s = JSON.parse(readText(root, '.claude/settings.json'));
  assert.deepEqual(s.enabledPlugins, { x: true });
  assert.deepEqual(s.claudeMdExcludes, ['**/mine/**']);
  assert.equal(s.hooks.PreToolUse.length, 1);
  assert.match(s.hooks.PreToolUse[0].hooks[0].command, /foreign/);
  assert.equal(s.hooks.SessionStart, undefined);
  assert.ok(exists(root, '.agents/hooks.json'));
  assert.deepEqual(plan(root, cfg).writes, []);
  assert.deepEqual(plan(root, cfg).deletes, []);
  const bare = makeRepo({ 'AGENTS.md': HUB, 'supabase/AGENTS.md': '# s\n' });
  sync(bare, cfg);
  assert.equal(exists(bare, '.claude/settings.json'), false);
  assert.equal(exists(bare, '.claude/rules/supabase.md'), false);
});

test('tools: codex only writes the hub block, maintaining doc and git hooks', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, 'supabase/AGENTS.md': '# s\n' });
  const cfg = cfgFor({ tools: ['codex'] });
  const p = sync(root, cfg);
  assert.deepEqual(p.writes.map((w) => w.rel).sort(),
    ['.githooks/commit-msg', '.githooks/pre-commit', '.githooks/pre-push', '.gitattributes', 'AGENTS.md',
      'docs/agents/maintaining-agent-docs.md'].sort());
  assert.deepEqual(plan(root, cfg).writes, []);
});

const CI = '.github/workflows/agent-docs.yml';

test('ci "github" writes the generated workflow once; a rerun plans nothing', () => {
  const root = makeRepo({ 'AGENTS.md': HUB });
  sync(root, cfgFor({ ci: 'github' }));
  assert.match(readText(root, CI), /^# agent-docs:generated\n/);
  const again = plan(root, cfgFor({ ci: 'github' }));
  assert.ok(!again.writes.some((w) => w.rel === CI));
  assert.equal(plan(root).writes.some((w) => w.rel === CI), false, 'default ci is none');
});

test('ci "github" refuses to overwrite a hand-written workflow at the path', () => {
  const root = makeRepo({ 'AGENTS.md': HUB, [CI]: 'name: mine\n' });
  assert.throws(() => plan(root, cfgFor({ ci: 'github' })), (e) => e instanceof SyncError && e.message.includes(CI) && /rerun `sync`/.test(e.message));
});

test('ci "none" deletes a generated workflow and keeps a hand-written one', () => {
  const root = makeRepo({ 'AGENTS.md': HUB });
  sync(root, cfgFor({ ci: 'github' }));
  git(root, ['add', '-A']);
  assert.deepEqual(plan(root).deletes, [CI]);
  const mine = makeRepo({ 'AGENTS.md': HUB, [CI]: 'name: mine\n' });
  assert.deepEqual(plan(mine).deletes, []);
});
