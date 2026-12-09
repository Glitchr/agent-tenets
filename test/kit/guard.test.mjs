import './testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { makeRepo, cleanup } from './testkit.mjs';
import { ciWorkflow, adapterFile } from '../../skills/agent-docs/kit/lib/generate.mjs';

after(cleanup);

const BEGIN = '<!-- agent-docs:begin -->';
const END = '<!-- agent-docs:end -->';
const MARKED = '# agent-docs';
const C = '.agents/kit/config.json';

/** Run the installed guard against a payload; returns raw stdout. */
function run(root, stdin) {
  const r = spawnSync(process.execPath, [join(root, '.agents', 'kit', 'guard.mjs')], {
    input: typeof stdin === 'string' ? stdin : JSON.stringify(stdin), encoding: 'utf8', cwd: join(root, '.agents'),
  });
  assert.equal(r.status, 0, `guard must exit 0: ${r.stderr}`);
  return r.stdout;
}

const SHAPES = {
  claude: {
    write: (root, rel, content) => ({ hook_event_name: 'PreToolUse', cwd: root, tool_name: 'Write', tool_input: { file_path: join(root, rel), content } }),
    edit: (root, rel, o, n) => ({ hook_event_name: 'PreToolUse', cwd: root, tool_name: 'Edit', tool_input: { file_path: join(root, rel), old_string: o, new_string: n, replace_all: false } }),
    sh: (root, command) => ({ hook_event_name: 'PreToolUse', cwd: root, tool_name: 'PowerShell', tool_input: { command } }),
  },
  agy: {
    write: (root, rel, content) => ({ hookEventName: 'PreToolUse', cwd: root, toolCall: { name: 'write_file', args: { Path: join(root, rel), Content: content, Overwrite: true } }, workspacePaths: [root] }),
    edit: (root, rel, o, n) => ({ hookEventName: 'PreToolUse', cwd: root, toolCall: { name: 'edit_file', args: { Path: join(root, rel), Edits: [{ Target: o, Replacement: n }] } }, workspacePaths: [root] }),
    sh: (root, command) => ({ hookEventName: 'PreToolUse', cwd: root, toolCall: { name: 'run_command', args: { CommandLine: command } }, workspacePaths: [root] }),
  },
};

/** The deny reason, or null for an allow; asserts each caller's exact output format. */
function verdict(shape, out) {
  if (shape === 'claude') {
    if (out === '') return null;
    assert.ok(!out.includes('"decision"'), 'a Claude caller never gets the agy shape');
    const o = JSON.parse(out).hookSpecificOutput;
    assert.equal(o.hookEventName, 'PreToolUse');
    assert.equal(o.permissionDecision, 'deny');
    return o.permissionDecisionReason;
  }
  const o = JSON.parse(out);
  if (o.decision === 'allow') { assert.equal(out.trim(), '{"decision":"allow"}'); return null; }
  assert.equal(o.decision, 'deny');
  return o.reason;
}

const hubOf = (n, extra = '') => `MARK\n${extra}${'x'.repeat(n - 6 - extra.length)}\n`;

for (const shape of Object.keys(SHAPES)) {
  const S = SHAPES[shape];
  const check = (root, payload) => verdict(shape, run(root, payload));

  test(`${shape}: G1 CLAUDE.md and CLAUDE.local.md`, () => {
    const root = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
    assert.match(check(root, S.write(root, 'CLAUDE.md', 'x')), /\.claude\/rules\/claude\.md/);
    assert.match(check(root, S.write(root, 'CLAUDE.local.md', 'x')), /claude-md-and-agents-md/);
    assert.match(check(root, S.write(root, 'sub/CLAUDE.md', 'x')), /\.claude\/rules\/claude\.md/);
    assert.equal(check(root, S.write(root, '.claude/rules/claude.md', 'x')), null);
    assert.equal(check(root, S.write(root, 'node_modules/p/CLAUDE.md', 'x')), null, 'vendored');
    assert.equal(check(root, { ...S.write(root, 'x', 'y'), cwd: root, ...(shape === 'claude'
      ? { tool_input: { file_path: join(root, '..', 'outside', 'CLAUDE.md'), content: 'x' } }
      : { toolCall: { name: 'write_file', args: { Path: join(root, '..', 'outside', 'CLAUDE.md'), Content: 'x' } } }) }), null, 'outside the repo');
  });

  test(`${shape}: a relative path resolves against the payload cwd, never the process cwd`, () => {
    const root = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
    const p = S.write(root, 'x', 'y');
    if (shape === 'claude') p.tool_input.file_path = 'CLAUDE.md'; else p.toolCall.args.Path = 'CLAUDE.md';
    assert.ok(check(root, p));
  });

  test(`${shape}: G2 budget`, () => {
    const grow = makeRepo({ 'AGENTS.md': hubOf(23000) }, { kit: true });
    assert.match(check(grow, S.edit(grow, 'AGENTS.md', 'MARK', `MARK${'y'.repeat(1000)}`)), /23900|bytes/);

    const shrink = makeRepo({ 'AGENTS.md': `MARK\n${'z'.repeat(500)}\n${'x'.repeat(25494)}\n` }, { kit: true });
    assert.equal(check(shrink, S.edit(shrink, 'AGENTS.md', 'z'.repeat(500), '')), null);

    const fresh = makeRepo({ 'README.md': 'r' }, { kit: true });
    assert.ok(check(fresh, S.write(fresh, 'AGENTS.md', hubOf(24500))), 'a new hub over budget');

    const warn = makeRepo({ 'AGENTS.md': hubOf(21000) }, { kit: true });
    assert.equal(check(warn, S.edit(warn, 'AGENTS.md', 'MARK', `MARK${'y'.repeat(1500)}`)), null, 'the 22,000 warning never denies');

    const miss = makeRepo({ 'AGENTS.md': hubOf(23000) }, { kit: true });
    assert.equal(check(miss, S.edit(miss, 'AGENTS.md', 'NOT THERE', 'y'.repeat(5000))), null, 'target not found');
  });

  test(`${shape}: G3 owned parts`, () => {
    const hub = `# Title\n${BEGIN}\n- rule\n${END}\n`;
    const settings = JSON.stringify({
      model: 'x',
      hooks: { PreToolUse: [{ matcher: 'Write|Edit|Bash|PowerShell', hooks: [{ type: 'command', command: 'node "${CLAUDE_PROJECT_DIR}/.agents/kit/guard.mjs"' }] }] },
    }, null, 2);
    const root = makeRepo({
      'AGENTS.md': hub, '.claude/settings.json': settings, '.githooks/pre-commit': `#!/bin/sh\necho mine\nnode x ${MARKED}\n`,
    }, { kit: true });
    assert.match(check(root, S.edit(root, 'AGENTS.md', '- rule', '- other')), /sync/);
    assert.equal(check(root, S.edit(root, 'AGENTS.md', '# Title', '# Better')), null);
    assert.equal(check(root, S.edit(root, '.claude/settings.json', '"model": "x"', '"model": "x", "permissions": {}')), null);
    assert.match(check(root, S.edit(root, '.claude/settings.json', 'guard.mjs', 'other.mjs')), /sync/);
    assert.match(check(root, S.edit(root, '.githooks/pre-commit', `node x ${MARKED}`, `node y ${MARKED}`)), /sync/);
    assert.match(check(root, S.edit(root, '.githooks/pre-commit', 'echo mine', 'echo yours')) ?? '', /sync/, 'a line above the marked line');
    assert.equal(check(root, S.edit(root, '.githooks/pre-commit', `node x ${MARKED}\n`, `node x ${MARKED}\necho after\n`)), null, 'a line below it');
    assert.match(check(root, S.edit(root, '.githooks/pre-commit', 'echo mine', 'exit 0')) ?? '', /sync/, 'an exit above the marked line');
    assert.match(check(root, S.write(root, '.husky/_/h', 'exit 0\n')) ?? '', /husky/, "husky's runtime under .husky/_");
    assert.equal(check(root, S.write(root, 'AGENTS.md', `# New\n${BEGIN}\n- rule\n${END}\n`)), null, 'a full write that keeps the owned block');
    assert.match(check(root, S.write(root, 'AGENTS.md', '# New\n')), /sync/, 'a full write that drops the block');
  });

  test(`${shape}: G4 shell bypass`, () => {
    const root = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
    for (const c of ['git commit --no-verify -m x', 'git commit -nm "x"', '$env:HUSKY="0"; git push', 'git config core.hooksPath /tmp/h']) {
      assert.match(check(root, S.sh(root, c)), /terminal/, c);
    }
    for (const c of ['git commit -m "fix: block --no-verify"', 'git push', 'git config core.hooksPath']) {
      assert.equal(check(root, S.sh(root, c)), null, c);
    }
  });
}

test('G2: crossing 200 lines is denied with claude-code in tools and allowed without it', () => {
  const hub = 'MARK\n' + 'l\n'.repeat(198);
  const claude = makeRepo({ 'AGENTS.md': hub, '.agents/kit/config.json': '{"tools": ["claude-code"]}' }, { kit: true });
  const agy = makeRepo({ 'AGENTS.md': hub, '.agents/kit/config.json': '{"tools": ["agy"]}' }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    assert.match(verdict(shape, run(claude, S.edit(claude, 'AGENTS.md', 'MARK', 'MARK\nl\nl'))) ?? '', /lines/);
    assert.equal(verdict(shape, run(agy, S.edit(agy, 'AGENTS.md', 'MARK', 'MARK\nl\nl'))), null);
  }
});

test('garbage stdin allows in the agy form', () => {
  const root = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
  assert.equal(run(root, 'not json').trim(), '{"decision":"allow"}');
  assert.equal(run(root, '').trim(), '{"decision":"allow"}');
  assert.equal(run(root, '{"x":1}').trim(), '{"decision":"allow"}');
});

test('a broken payload from a known caller allows in that caller\'s form', () => {
  const root = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
  assert.equal(run(root, { tool_name: 'Write', tool_input: null }), '');
  assert.equal(run(root, { toolCall: { name: 'write_file', args: null } }).trim(), '{"decision":"allow"}');
});

test('a malformed config.json fails open for budget only: G1 and ownership run on the default config', () => {
  const root = makeRepo({ 'AGENTS.md': hubOf(23000), '.agents/kit/config.json': '{nope' }, { kit: true });
  assert.equal(verdict('claude', run(root, SHAPES.claude.edit(root, 'AGENTS.md', 'MARK', `MARK${'y'.repeat(1000)}`))), null);
  assert.ok(verdict('claude', run(root, SHAPES.claude.write(root, 'CLAUDE.md', 'x'))));
  const owned = makeRepo({ 'AGENTS.md': `# T\n${BEGIN}\n- rule\n${END}\n`, '.agents/kit/config.json': '{nope' }, { kit: true });
  assert.match(verdict('claude', run(owned, SHAPES.claude.edit(owned, 'AGENTS.md', '- rule', '- other'))) ?? '', /generated by `sync`/);
});

test('kit code under .agents/kit is not agent-editable; config.json is, while it stays valid', () => {
  const root = makeRepo({ 'AGENTS.md': 'hub\n', '.agents/kit/config.json': '{"profile":"lite"}\n' }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    assert.match(verdict(shape, run(root, S.write(root, '.agents/kit/guard.mjs', 'process.exit(0)'))) ?? '', /kit code/);
    assert.match(verdict(shape, run(root, S.write(root, '.agents/kit/lib/new.mjs', 'x'))) ?? '', /kit code/);
    if (process.platform === 'win32') {
      assert.match(verdict(shape, run(root, S.write(root, '.AGENTS/Kit/guard.mjs', 'x'))) ?? '', /kit code/);
    }
    assert.equal(verdict(shape, run(root, S.edit(root, '.agents/kit/config.json', 'lite', 'full'))), null);
    assert.match(verdict(shape, run(root, S.write(root, '.agents/kit/config.json', '{nope'))) ?? '', /no longer parse/);
  }
});

test('Claude and agy hooks are told apart by shape, never by the decision they would print', () => {
  const root = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
  const out = run(root, SHAPES.claude.write(root, 'CLAUDE.md', 'x'));
  assert.ok(!out.includes('"decision"'));
});

import { canonRel } from '../../skills/agent-docs/kit/guard.mjs';

test('G3: breaking the managed-block markers is denied; an already broken file is editable', () => {
  const root = makeRepo({ 'AGENTS.md': `# T\n${BEGIN}\n- rule\n${END}\n` }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    assert.match(verdict(shape, run(root, S.edit(root, 'AGENTS.md', END, 'x'))), /markers would become unbalanced/);
    assert.match(verdict(shape, run(root, S.write(root, 'AGENTS.md', `# T\n${BEGIN}\n- rule\n`))), /markers would become unbalanced/);
  }
  const broken = makeRepo({ 'AGENTS.md': `# T\n${BEGIN}\n- rule\n` }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    assert.equal(verdict(shape, run(broken, SHAPES[shape].edit(broken, 'AGENTS.md', '# T', '# U'))), null);
  }
});

test('G3: an agy edit with a duplicate Target in a kit-owned file is denied, elsewhere allowed', () => {
  const root = makeRepo({ 'AGENTS.md': `# T\n- rule\n${BEGIN}\n- rule\n${END}\n`, 'src/x.ts': 'a\na\n' }, { kit: true });
  assert.match(verdict('agy', run(root, SHAPES.agy.edit(root, 'AGENTS.md', '- rule', '- other'))), /ambiguous edit to a kit-owned file/);
  assert.equal(verdict('agy', run(root, SHAPES.agy.edit(root, 'src/x.ts', 'a', 'b'))), null);
  assert.equal(verdict('claude', run(root, SHAPES.claude.edit(root, 'src/x.ts', 'a', 'b'))), null);
});

test('canonRel folds kit paths on a case-insensitive filesystem only', () => {
  assert.equal(canonRel('agents.md', true), 'AGENTS.md');
  assert.equal(canonRel('Sub/agents.MD', true), 'Sub/AGENTS.md');
  assert.equal(canonRel('.Claude/Settings.JSON', true), '.claude/settings.json');
  assert.equal(canonRel('.Agents/Hooks.json', true), '.agents/hooks.json');
  assert.equal(canonRel('.GitHooks/pre-commit', true), '.githooks/pre-commit');
  assert.equal(canonRel('.GITATTRIBUTES', true), '.gitattributes');
  assert.equal(canonRel('agents.md', false), 'agents.md');
});

test('G3 on a case-insensitive platform: an edit through a differently cased path is still denied', { skip: process.platform === 'linux' }, () => {
  const root = makeRepo({ 'AGENTS.md': `# T\n${BEGIN}\n- rule\n${END}\n` }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    assert.match(verdict(shape, run(root, SHAPES[shape].edit(root, 'agents.md', '- rule', '- other'))), /sync/);
  }
});

test('canonRel strips NTFS trailing dots, spaces and streams when folding', () => {
  for (const p of ['AGENTS.md.', 'AGENTS.md ', 'AGENTS.md::$DATA', 'agents.md...', 'AGENTS.md:stream']) assert.equal(canonRel(p, true), 'AGENTS.md', p);
  assert.equal(canonRel('Sub./agents.md.', true), 'Sub/AGENTS.md');
  assert.equal(canonRel('AGENTS.md.', false), 'AGENTS.md.');
});

test('disableAllHooks is owned in settings.json and denied in settings.local.json', () => {
  const settings = JSON.stringify({ model: 'x' }, null, 2);
  const root = makeRepo({ 'AGENTS.md': 'hub\n', '.claude/settings.json': settings }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    assert.match(verdict(shape, run(root, S.edit(root, '.claude/settings.json', '"model": "x"', '"model": "x", "disableAllHooks": true'))) ?? '', /disableAllHooks/);
    assert.match(verdict(shape, run(root, S.write(root, '.claude/settings.local.json', '{"disableAllHooks": true}'))) ?? '', /disableAllHooks/);
    assert.equal(verdict(shape, run(root, S.write(root, '.claude/settings.local.json', '{"permissions": {}}'))), null);
  }
});

test('an edit the guard cannot apply to a file with kit-owned parts is denied; elsewhere it is left to the tool', () => {
  const root = makeRepo({ 'AGENTS.md': `# T\n${BEGIN}\n- rule\n${END}\n`, 'README.md': 'hi\n' }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    assert.match(verdict(shape, run(root, S.edit(root, 'AGENTS.md', 'no such text', 'x'))) ?? '', /exact/);
    assert.equal(verdict(shape, run(root, S.edit(root, 'README.md', 'no such text', 'x'))), null);
  }
});

test("git's own files under .git/ are not agent-writable", () => {
  const root = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    assert.match(verdict(shape, run(root, S.write(root, '.git/config', '[core]\n\thooksPath = /dev/null\n'))) ?? '', /\.git\//);
    assert.match(verdict(shape, run(root, S.write(root, '.git/hooks/pre-commit', 'exit 0\n'))) ?? '', /\.git\//);
    assert.equal(verdict(shape, run(root, S.write(root, '.github/workflows/ci.yml', 'x'))), null);
  }
});

test('a Windows 8.3 short path to the repo is the repo', { skip: process.platform !== 'win32' }, (t) => {
  const root = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
  // verbatim: Node would otherwise escape the inner quotes and cmd would echo them back as part of the path
  const r = spawnSync('cmd', ['/d', '/s', '/c', `"for %I in ("${root}") do @echo %~sI"`],
    { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true });
  const short = r.stdout.trim();
  if (!short || short.toLowerCase() === root.toLowerCase()) { t.skip('no 8.3 names on this volume'); return; }
  assert.match(verdict('claude', run(root, SHAPES.claude.write(short, 'CLAUDE.md', 'x'))) ?? '', /CLAUDE\.md/);
});

test('a git dir outside the repo (worktree or --separate-git-dir) is not agent-writable', () => {
  const root = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
  const sep = mkdtempSync(join(tmpdir(), 'agent-docs-gitdir-'));
  after(() => rmSync(sep, { recursive: true, force: true }));
  const moved = join(sep, 'repo.git');
  const r = spawnSync('git', ['init', '-q', `--separate-git-dir=${moved}`], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    const write = (abs) => { const c = S.write(root, 'x', '[core]\n'); if (c.tool_input) c.tool_input.file_path = abs; else c.toolCall.args.Path = abs; return c; };
    assert.match(verdict(shape, run(root, write(join(moved, 'config')))) ?? '', /git's own state/);
    assert.match(verdict(shape, run(root, write(join(moved, 'hooks', 'pre-commit')))) ?? '', /git's own state/);
    assert.equal(verdict(shape, run(root, write(join(sep, 'notes.txt')))), null);
  }
});

test('settings that switch hooks off or preload code into them are denied, user-level ones included', () => {
  const root = makeRepo({ 'AGENTS.md': 'hub\n', '.claude/settings.json': '{}\n' }, { kit: true });
  const home = mkdtempSync(join(tmpdir(), 'agent-docs-home-'));
  after(() => rmSync(home, { recursive: true, force: true }));
  const runHome = (stdin) => {
    const r = spawnSync(process.execPath, [join(root, '.agents', 'kit', 'guard.mjs')], {
      input: JSON.stringify(stdin), encoding: 'utf8', cwd: join(root, '.agents'),
      env: { ...process.env, HOME: home, USERPROFILE: home, AGENT_DOCS_HOME: join(home, 'elsewhere') },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const W = (abs, content) => ({ hook_event_name: 'PreToolUse', cwd: root, tool_name: 'Write', tool_input: { file_path: abs, content } });
  const user = join(home, '.claude', 'settings.json');
  assert.match(verdict('claude', runHome(W(user, '{"disableAllHooks": true}'))) ?? '', /disableAllHooks/);
  assert.match(verdict('claude', runHome(W(user, '{"env": {"NODE_OPTIONS": "--import ./x.mjs"}}'))) ?? '', /NODE_OPTIONS/);
  assert.equal(verdict('claude', runHome(W(user, '{"model": "x"}'))), null);
  assert.equal(verdict('claude', runHome(W(user, '{"env": {"NODE_OPTIONS": "--max-old-space-size=4096"}}'))), null);
  for (const rel of ['.claude/settings.json', '.claude/settings.local.json']) {
    assert.match(verdict('claude', runHome(W(join(root, rel), '{"env": {"NODE_OPTIONS": "--require=./x.cjs"}}'))) ?? '', /NODE_OPTIONS/, rel);
  }
});

test('settings env that turns the git hooks off is denied; CLAUDE_CONFIG_DIR and NTFS aliases count as user settings', () => {
  const root = makeRepo({ 'AGENTS.md': 'hub\n', '.claude/settings.json': '{}\n' }, { kit: true });
  const home = mkdtempSync(join(tmpdir(), 'agent-docs-home-'));
  const cfgDir = mkdtempSync(join(tmpdir(), 'agent-docs-cfg-'));
  after(() => { rmSync(home, { recursive: true, force: true }); rmSync(cfgDir, { recursive: true, force: true }); });
  const runHome = (stdin) => {
    const r = spawnSync(process.execPath, [join(root, '.agents', 'kit', 'guard.mjs')], {
      input: JSON.stringify(stdin), encoding: 'utf8', cwd: join(root, '.agents'),
      env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: cfgDir },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const W = (abs, content) => ({ hook_event_name: 'PreToolUse', cwd: root, tool_name: 'Write', tool_input: { file_path: abs, content } });
  const settings = join(root, '.claude', 'settings.json');
  assert.match(verdict('claude', runHome(W(settings, '{"env": {"HUSKY": "0"}}'))) ?? '', /HUSKY/);
  assert.match(verdict('claude', runHome(W(settings, '{"env": {"GIT_CONFIG_COUNT": "1"}}'))) ?? '', /GIT_CONFIG_COUNT/);
  assert.equal(verdict('claude', runHome(W(settings, '{"env": {"HUSKY": "1", "DEBUG": "x"}}'))), null);
  assert.match(verdict('claude', runHome(W(join(cfgDir, 'settings.json'), '{"disableAllHooks": true}'))) ?? '', /disableAllHooks/);
  assert.match(verdict('claude', runHome(W(join(home, '.claude', 'settings.json'), '{"disableAllHooks": true}'))) ?? '', /disableAllHooks/);
  if (process.platform === 'win32') {
    for (const alias of ['settings.json.', 'settings.json ', 'settings.json::$DATA', 'SETTINGS.JSON']) {
      assert.match(verdict('claude', runHome(W(join(cfgDir, alias), '{"disableAllHooks": true}'))) ?? '', /disableAllHooks/, alias);
    }
  }
});

test('an agent cannot turn ci off; turning it on, or edits that keep it on, are allowed', () => {
  const on = '{\n  "profile": "lite",\n  "ci": "github"\n}\n';
  const root = makeRepo({ 'AGENTS.md': 'hub\n', '.agents/kit/config.json': on }, { kit: true });
  const off = makeRepo({ 'AGENTS.md': 'hub\n', '.agents/kit/config.json': '{\n  "ci": "none"\n}\n' }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    assert.match(verdict(shape, run(root, S.edit(root, '.agents/kit/config.json', '"github"', '"none"'))) ?? '', /`ci`/);
    assert.match(verdict(shape, run(root, S.write(root, '.agents/kit/config.json', '{"profile": "lite"}'))) ?? '', /`ci`/);
    assert.match(verdict(shape, run(root, S.write(root, '.agents/kit/config.json', '{"ci": "gitlab"}'))) ?? '', /no longer parse/);
    assert.equal(verdict(shape, run(root, S.edit(root, '.agents/kit/config.json', '"lite"', '"full"'))), null);
    assert.equal(verdict(shape, run(off, S.edit(off, '.agents/kit/config.json', '"none"', '"github"'))), null);
  }
});

test('an agent cannot switch profile from full to lite; lite to full and unrelated edits are allowed', () => {
  const full = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{\n  "profile": "full"\n}\n' }, { kit: true });
  const absent = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{\n  "staleness": "warn"\n}\n' }, { kit: true });
  const none = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
  const lite = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{\n  "profile": "lite",\n  "staleness": "warn"\n}\n' }, { kit: true });
  const broken = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{ nope' }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    const deny = (root, p) => assert.match(verdict(shape, run(root, p)) ?? '', /`profile` from `full` to `lite`/);
    const allow = (root, p) => assert.equal(verdict(shape, run(root, p)), null);
    deny(full, S.edit(full, C, '"full"', '"lite"'));
    deny(full, S.write(full, C, '{"profile": "lite"}'));
    deny(absent, S.edit(absent, C, '"staleness": "warn"', '"profile": "lite"'));
    deny(none, S.write(none, C, '{"profile": "lite"}'));
    allow(lite, S.edit(lite, C, '"lite"', '"full"'));
    allow(lite, S.edit(lite, C, '"warn"', '"strict"'));
    allow(broken, S.write(broken, C, '{"profile": "lite"}'));
    // Dropping `profile` from a lite file reads as full: an upgrade, so allowed.
    allow(lite, S.write(lite, C, '{"staleness": "warn"}'));
  }
  if (process.platform === 'win32') {
    assert.match(verdict('claude', run(full, SHAPES.claude.edit(full, '.agents/kit/CONFIG.json', '"full"', '"lite"'))) ?? '', /`profile`/);
  }
});

test('an agent cannot turn rulesChangedTrailer off; turning it on and unrelated edits are allowed', () => {
  const req = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{\n  "rulesChangedTrailer": "required"\n}\n' }, { kit: true });
  const absent = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{\n  "staleness": "warn"\n}\n' }, { kit: true });
  const none = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
  const off = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{\n  "rulesChangedTrailer": "off",\n  "staleness": "warn"\n}\n' }, { kit: true });
  const broken = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{ nope' }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    const deny = (root, p) => assert.match(verdict(shape, run(root, p)) ?? '', /`rulesChangedTrailer` off/);
    const allow = (root, p) => assert.equal(verdict(shape, run(root, p)), null);
    deny(req, S.edit(req, C, '"required"', '"off"'));
    deny(absent, S.edit(absent, C, '"staleness": "warn"', '"rulesChangedTrailer": "off"'));
    deny(req, S.write(req, C, '{"rulesChangedTrailer": "off"}'));
    deny(none, S.write(none, C, '{"rulesChangedTrailer": "off"}'));
    allow(off, S.edit(off, C, '"off"', '"required"'));
    allow(off, S.write(off, C, '{"staleness": "warn"}'));
    allow(off, S.edit(off, C, '"warn"', '"strict"'));
    allow(broken, S.write(broken, C, '{"rulesChangedTrailer": "off"}'));
  }
});

for (const [key, strong, weak, text] of [
  ['staleness', 'strict', 'warn', /`staleness` from `strict` to `warn`/],
  ['referenceCheck', 'error', 'warn', /`referenceCheck` from `error` to `warn`/],
]) {
  test(`an agent cannot move ${key} from "${strong}" back to "${weak}"; raising it and unrelated edits are allowed`, () => {
    const hi = makeRepo({ 'AGENTS.md': 'hub\n', [C]: `{\n  "${key}": "${strong}"\n}\n` }, { kit: true });
    const lo = makeRepo({ 'AGENTS.md': 'hub\n', [C]: `{\n  "${key}": "${weak}",\n  "profile": "full"\n}\n` }, { kit: true });
    const broken = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{ nope' }, { kit: true });
    for (const shape of ['claude', 'agy']) {
      const S = SHAPES[shape];
      const deny = (root, p) => assert.match(verdict(shape, run(root, p)) ?? '', text);
      const allow = (root, p) => assert.equal(verdict(shape, run(root, p)), null);
      deny(hi, S.edit(hi, C, `"${strong}"`, `"${weak}"`));
      deny(hi, S.write(hi, C, '{}'));
      allow(lo, S.edit(lo, C, `"${weak}"`, `"${strong}"`));
      allow(lo, S.edit(lo, C, '"full"', '"full" ')); // unrelated edit while weak
      allow(broken, S.write(broken, C, `{"${key}": "${weak}"}`));
    }
  });
}

test('an agent cannot remove claude-code, agy or codex from tools; adding a tool or dropping an unknown one is allowed', () => {
  const all = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{"tools": ["claude-code", "agy", "codex"]}' }, { kit: true });
  const agy = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{"tools": ["agy"]}' }, { kit: true });
  const extra = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{"tools": ["agy", "x"]}' }, { kit: true });
  const none = makeRepo({ 'AGENTS.md': 'hub\n' }, { kit: true });
  const nokey = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{"profile": "full"}' }, { kit: true });
  const broken = makeRepo({ 'AGENTS.md': 'hub\n', [C]: '{ nope' }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    const deny = (root, p, tool) => assert.match(verdict(shape, run(root, p)) ?? '', new RegExp(`removing \`${tool}\` from \`tools\``));
    const allow = (root, p) => assert.equal(verdict(shape, run(root, p)), null);
    deny(all, S.write(all, C, '{"tools": ["claude-code", "agy"]}'), 'codex');
    deny(all, S.edit(all, C, '"claude-code", ', ''), 'claude-code');
    deny(none, S.write(none, C, '{"tools": ["claude-code"]}'), 'agy');
    deny(nokey, S.write(nokey, C, '{"profile": "full", "tools": ["claude-code", "agy"]}'), 'codex');
    allow(agy, S.write(agy, C, '{"tools": ["agy", "codex"]}'));
    allow(extra, S.write(extra, C, '{"tools": ["agy"]}'));
    allow(broken, S.write(broken, C, '{"tools": ["agy"]}'));
  }
});

// Each pair downgrades two neighbouring rules at once; the earlier rule's text must win. Together the
// pairs pin the whole chain, so swapping any two neighbours fails one of them.
const ORDER = [
  ['ci', { ci: 'github' }, { ci: 'none' }, /turning `ci` off/],
  ['profile', { profile: 'full' }, { profile: 'lite' }, /`profile` from `full` to `lite`/],
  ['trailer', { rulesChangedTrailer: 'required' }, { rulesChangedTrailer: 'off' }, /`rulesChangedTrailer` off/],
  ['staleness', { staleness: 'strict' }, { staleness: 'warn' }, /`staleness` from/],
  ['referenceCheck', { referenceCheck: 'error' }, { referenceCheck: 'warn' }, /`referenceCheck` from/],
  ['tools', { tools: ['claude-code', 'agy', 'codex'] }, { tools: ['agy'] }, /from `tools`/],
];

test('config rules report in order ci, profile, trailer, staleness, referenceCheck, tools', () => {
  for (let i = 0; i + 1 < ORDER.length; i++) {
    const [first, firstWas, firstNext, firstText] = ORDER[i];
    const [second, secondWas, secondNext, secondText] = ORDER[i + 1];
    const root = makeRepo({ 'AGENTS.md': 'hub\n', [C]: JSON.stringify({ ...firstWas, ...secondWas }) }, { kit: true });
    for (const shape of ['claude', 'agy']) {
      const r = verdict(shape, run(root, SHAPES[shape].write(root, C, JSON.stringify({ ...firstNext, ...secondNext })))) ?? '';
      assert.match(r, firstText, `${first} before ${second}`);
      assert.doesNotMatch(r, secondText, `${first} before ${second}`);
    }
  }
});

test('wholly generated files (CI workflow, adapters) get the whole-file deny text; a hand-written workflow is editable', () => {
  const wf = '.github/workflows/agent-docs.yml';
  const root = makeRepo({ 'AGENTS.md': 'hub\n', [wf]: ciWorkflow(), '.claude/rules/x.md': adapterFile('x'), 'x/AGENTS.md': '# x\n',
    '.agents/kit/config.json': '{"ci": "github"}' }, { kit: true });
  const mine = makeRepo({ 'AGENTS.md': 'hub\n', [wf]: 'name: mine\n' }, { kit: true });
  for (const shape of ['claude', 'agy']) {
    const S = SHAPES[shape];
    for (const [rel, from] of [[wf, 'timeout-minutes: 10'], ['.claude/rules/x.md', '@../../x/AGENTS.md']]) {
      const why = verdict(shape, run(root, S.edit(root, rel, from, `${from}\n`))) ?? '';
      assert.match(why, /whole file is generated/, rel);
      assert.doesNotMatch(why, /freely/, rel);
    }
    assert.equal(verdict(shape, run(mine, S.edit(mine, wf, 'mine', 'ours'))), null);
  }
  assert.equal(canonRel('.GitHub/Workflows/Agent-Docs.yml', true), wf);
});
