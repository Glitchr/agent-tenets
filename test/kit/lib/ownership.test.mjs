import '../testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, cleanup } from '../testkit.mjs';
import { git } from '../../../skills/agent-docs/kit/lib/git.mjs';
import { ownedView, detectHusky } from '../../../skills/agent-docs/kit/lib/ownership.mjs';
import { DEFAULT_CONFIG } from '../../../skills/agent-docs/kit/lib/config.mjs';
import { adapterFile, docsRulesBlock, GENERATED, ciWorkflow } from '../../../skills/agent-docs/kit/lib/generate.mjs';
import { SyncError } from '../../../skills/agent-docs/kit/lib/errors.mjs';

after(cleanup);
const cfg = DEFAULT_CONFIG;
const ctx = { husky: false };
const guard = { matcher: 'Write|Edit|Bash|PowerShell', hooks: [{ type: 'command', command: 'node "${CLAUDE_PROJECT_DIR}/.agents/kit/guard.mjs"' }] };
const settings = (extra = {}) => JSON.stringify({
  permissions: { allow: ['Bash(ls)'] },
  claudeMdExcludes: ['**/node_modules/**', '**/mine/**'],
  hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'sh block-raw-db-push.sh' }] }, guard] },
  ...extra,
}, null, 2);

test('settings.json: ignores permissions and foreign hooks, tracks the guard matcher', () => {
  const a = ownedView('.claude/settings.json', settings(), cfg, ctx);
  const b = ownedView('.claude/settings.json', settings({ permissions: { deny: ['x'] } }), cfg, ctx);
  assert.equal(a, b);
  assert.ok(a.includes('node_modules'));
  assert.ok(!a.includes('mine'));
  assert.ok(!a.includes('block-raw-db-push'));
  const changed = JSON.parse(settings());
  changed.hooks.PreToolUse[1].matcher = 'Write';
  assert.notEqual(ownedView('.claude/settings.json', JSON.stringify(changed), cfg, ctx), a);
  assert.equal(ownedView('.claude/settings.json', JSON.stringify(JSON.parse(settings()), null, 4), cfg, ctx), a);
  assert.notEqual(ownedView('.claude/settings.json', settings({ disableAllHooks: true }), cfg, ctx), a, 'disableAllHooks is owned');
});

test('settings.json: invalid JSON is a SyncError', () => {
  assert.throws(() => ownedView('.claude/settings.json', '{"a":1,}', cfg, ctx), (e) => e instanceof SyncError && /not valid JSON/.test(e.message));
});

test('hooks.json: only agent-docs-* groups are owned', () => {
  const t = JSON.stringify({ mine: { a: 1 }, 'agent-docs-guard': { x: 1 } });
  const v = ownedView('.agents/hooks.json', t, cfg, ctx);
  assert.match(v, /agent-docs-guard/);
  assert.doesNotMatch(v, /mine/);
  assert.equal(ownedView('.agents/hooks.json', '{"mine":1}', cfg, ctx), '');
});

test('hub: the managed block only, EOL-normalized; nested AGENTS.md has no owned part', () => {
  const block = docsRulesBlock({ profile: 'full', githooks: false });
  const hub = `# Hub\r\n\r\n${block.replace(/\n/g, '\r\n')}tail\r\n`;
  assert.equal(ownedView('AGENTS.md', hub, cfg, ctx), block);
  assert.equal(ownedView('AGENTS.md', '# Hub\n', cfg, ctx), '');
  assert.equal(ownedView('supabase/AGENTS.md', '# x\n', cfg, ctx), null);
});

test('generated files: whole text when marked, null when hand-written', () => {
  assert.equal(ownedView('.claude/rules/a.md', adapterFile('a'), cfg, ctx), adapterFile('a'));
  assert.equal(ownedView('.claude/rules/a.md', '@../../a/AGENTS.md\n', cfg, ctx), null);
  assert.equal(ownedView('docs/agents/maintaining-agent-docs.md', `${GENERATED}\n# x\n`, cfg, ctx), `${GENERATED}\n# x\n`);
});

test('git hooks: every command line above the first marked line is owned (fail closed)', () => {
  const t = ['#!/bin/sh', '# lint first', '', 'npx lint-staged', 'foo # agent-docs', 'bar', ''].join('\n');
  assert.equal(ownedView('.husky/pre-commit', t, cfg, ctx), ['shebang: #!/bin/sh', 'above: npx lint-staged', 'foo # agent-docs'].join('\n'));
});

test('git hooks: a line that can end the hook before the marked line is owned too', () => {
  const plain = '#!/bin/sh\nnpm test\nfoo # agent-docs\n';
  for (const stop of ['exit 0', '  exit', 'return 0', 'exec true', '[ -n "$CI" ] && exit 0', 'if true; then exit 0; fi',
    '{ exit; }', '( exit 0 )', 'kill $', '. ./skip.sh', 'source ./skip.sh', 'f() { exit 0; }']) {
    const t = plain.replace('npm test', `npm test\n${stop}`);
    assert.notEqual(ownedView('.husky/pre-commit', t, cfg, ctx), ownedView('.husky/pre-commit', plain, cfg, ctx), stop);
  }
  const both = ['shebang: #!/bin/sh', 'above: npm test', 'foo # agent-docs'].join(String.fromCharCode(10));
  assert.equal(ownedView('.husky/pre-commit', `${plain}exit 0${String.fromCharCode(10)}`, cfg, ctx), both, 'after the marked line');
  assert.equal(ownedView('.husky/pre-commit', plain.replace('npm test', '# exit early? no'), cfg, ctx), ['shebang: #!/bin/sh', 'foo # agent-docs'].join(String.fromCharCode(10)));
  assert.notEqual(ownedView('.husky/pre-commit', plain.replace('#!/bin/sh', '#!/bin/true'), cfg, ctx),
    ownedView('.husky/pre-commit', plain, cfg, ctx), 'the shebang picks the interpreter');
});

test('git hooks: marked lines and the commands above them; husky empties .githooks and .gitattributes', () => {
  const t = '#!/bin/sh\nnpm test\nfoo # agent-docs\nbar\n';
  const owned = ['shebang: #!/bin/sh', 'above: npm test', 'foo # agent-docs'].join(String.fromCharCode(10));
  assert.equal(ownedView('.husky/pre-push', t, cfg, ctx), owned);
  assert.equal(ownedView('.githooks/pre-commit', t, cfg, ctx), owned);
  assert.equal(ownedView('.githooks/pre-commit', t, cfg, { husky: true }), '');
  const ga = 'a\n# agent-docs\n.githooks/* text eol=lf\nb\n';
  assert.equal(ownedView('.gitattributes', ga, cfg, ctx), '# agent-docs\n.githooks/* text eol=lf');
  assert.equal(ownedView('.gitattributes', ga, cfg, { husky: true }), '');
  assert.equal(ownedView('README.md', 'x', cfg, ctx), null);
});

test('detectHusky: .husky dir, or core.hooksPath under .husky', () => {
  assert.equal(detectHusky(makeRepo({ a: '1' })), false);
  assert.equal(detectHusky(makeRepo({ a: '1' }, { husky: true })), true);
  const r = makeRepo({ a: '1' });
  git(r, ['config', 'core.hooksPath', '.husky/_']);
  assert.equal(detectHusky(r), true);
  const g = makeRepo({ a: '1' });
  git(g, ['config', 'core.hooksPath', '.githooks']);
  mkdirSync(join(g, 'x'));
  assert.equal(detectHusky(g), false);
});

test('the CI workflow: owned whole when it carries the YAML marker, the user\'s when hand-written', () => {
  const w = ciWorkflow();
  assert.equal(ownedView('.github/workflows/agent-docs.yml', w.replace(/\n/g, '\r\n'), cfg, ctx), w);
  assert.equal(ownedView('.github/workflows/agent-docs.yml', 'name: mine\n', cfg, ctx), null);
});
