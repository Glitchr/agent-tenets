import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  adapterFile, docsRulesBlock, applyManagedBlock, maintainingDoc, gitHookLines, BEGIN, END, GENERATED, ciWorkflow, CI_MARKER,
} from '../../../skills/agent-docs/kit/lib/generate.mjs';
import { bytes } from '../../../skills/agent-docs/kit/lib/text.mjs';
import { CASES } from '../fixtures/maintaining/render.mjs';

test('adapterFile has frontmatter, marker first after it, and the import', () => {
  const t = adapterFile('supabase/functions');
  assert.equal(t, '---\npaths:\n  - "supabase/functions/**"\n---\n<!-- agent-docs:generated -->\n@../../supabase/functions/AGENTS.md\n');
  assert.ok(t.startsWith('---\npaths:'));
  assert.equal(t.split('\n')[4], GENERATED);
});

test('docsRulesBlock: full, lite and githooks variants', () => {
  const full = docsRulesBlock({ profile: 'full', githooks: false });
  assert.ok(full.startsWith(BEGIN + '\n') && full.endsWith(END + '\n'));
  assert.match(full, /spoke/);
  assert.match(full, /CLAUDE\.local\.md/);
  assert.match(full, /--no-verify/);
  assert.match(full, /maintaining-agent-docs\.md/);
  assert.doesNotMatch(full, /core\.hooksPath/);
  const lite = docsRulesBlock({ profile: 'lite', githooks: false });
  assert.doesNotMatch(lite, /spoke/);
  assert.ok(bytes(lite) < 900, String(bytes(lite)));
  assert.ok(bytes(full) < 900, String(bytes(full)));
  const gh = docsRulesBlock({ profile: 'full', githooks: true });
  assert.match(gh, /Run `git config core\.hooksPath \.githooks` once per clone\./);
});

test('applyManagedBlock appends, replaces in place, and rejects broken markers', () => {
  const block = docsRulesBlock({ profile: 'full', githooks: false });
  const appended = applyManagedBlock('# Hub\n- law\n', block);
  assert.equal(appended, '# Hub\n- law\n\n' + block);
  assert.equal(applyManagedBlock(appended, block), appended);
  const other = docsRulesBlock({ profile: 'lite', githooks: true });
  const text = 'before\r\n' + block + 'after\n';
  const out = applyManagedBlock(text, other);
  assert.ok(out.startsWith('before\r\n' + BEGIN));
  assert.ok(out.endsWith(END + '\nafter\n'));
  assert.equal(out, 'before\r\n' + other + 'after\n');
  assert.throws(() => applyManagedBlock(`${BEGIN}\n${BEGIN}\n${END}\n`, block), /markers/);
  assert.throws(() => applyManagedBlock(`${BEGIN}\n${END}\n${END}\n`, block), /markers/);
  assert.throws(() => applyManagedBlock(`${END}\n${BEGIN}\n`, block), /markers/);
  assert.throws(() => applyManagedBlock(`${BEGIN}\nno end\n`, block), /markers/);
});

test('maintainingDoc renders version and profile, marker first', () => {
  const full = maintainingDoc({ version: '2.0.0', profile: 'full' });
  assert.equal(full.split('\n')[0], GENERATED);
  assert.match(full, /2\.0\.0/);
  assert.doesNotMatch(full, /\{\{/);
  for (const w of ['Rules-Changed:', 'Docs-Reviewed:', '--no-verify', 'agent-docs*', 'covers:', 'K1', 'G4']) {
    assert.ok(full.includes(w), w);
  }
  const lite = maintainingDoc({ version: '2.0.0', profile: 'lite' });
  assert.doesNotMatch(lite, /\{\{/);
  assert.ok(lite.length < full.length);
});

test('gitHookLines wraps each command in the one-line guard', () => {
  const lite = gitHookLines('lite');
  assert.deepEqual(Object.keys(lite), ['pre-commit']);
  const full = gitHookLines('full');
  assert.deepEqual(Object.keys(full), ['pre-commit', 'commit-msg', 'pre-push']);
  for (const line of Object.values(full)) {
    assert.ok(!line.includes('\n'));
    assert.ok(line.startsWith('if [ -f .agents/kit/agent-docs.mjs ]'));
    assert.ok(line.endsWith('fi # agent-docs'));
    assert.ok(!line.includes('|| exit 0'));
  }
  assert.ok(full['pre-commit'].includes('node .agents/kit/agent-docs.mjs check --staged --fix --hook || exit $?;'));
  assert.ok(full['commit-msg'].includes('node .agents/kit/agent-docs.mjs commit-msg "$1" --hook || exit $?;'));
  assert.ok(full['pre-push'].includes('node .agents/kit/agent-docs.mjs stale --hook || exit $?;'));
  assert.equal(lite['pre-commit'], full['pre-commit']);
});

test('maintainingDoc: the lite text names only what lite runs and ships', () => {
  const lite = maintainingDoc({ version: '2.0.0', profile: 'lite' });
  const full = maintainingDoc({ version: '2.0.0', profile: 'full' });
  assert.doesNotMatch(lite, /spoke|K5|K6|K8|enforcement-backlog|docs\/architecture/);
  assert.doesNotMatch(lite, /\{\{/);
  for (const k of ['K1', 'K2', 'K3', 'K4', 'K7', 'K9', 'K10']) assert.match(lite, new RegExp(`- ${k} `), k);
  for (const k of ['K5', 'K6', 'K8']) assert.match(full, new RegExp(`- ${k} `), k);
  assert.match(full, /\n\n## Trailers\n/);
  assert.match(full, /enforcement-backlog/);
});

test('ciWorkflow: marker first, PR + merge queue triggers, read-only, check --staged', () => {
  const w = ciWorkflow();
  assert.equal(w.split('\n')[0], CI_MARKER);
  for (const s of ['pull_request:', 'merge_group:', 'workflow_dispatch:', 'contents: read', 'name: agent-docs',
    'persist-credentials: false', 'run: node .agents/kit/agent-docs.mjs check --staged']) assert.ok(w.includes(s), s);
});

test('ciWorkflow: setup-node caching off inside its with:, at node-version\'s indent', () => {
  assert.match(ciWorkflow(), /uses: actions\/setup-node@[0-9a-f]{40}[^\n]*\n(\s+)with:\n(\s+)node-version: 22\n\2package-manager-cache: false\n/);
});

test('ciWorkflow: action SHAs equal the ones this repo\'s own CI pins', () => {
  const own = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const pins = (t) => Object.fromEntries([...t.matchAll(/uses: (actions\/[\w-]+)@([0-9a-f]{40})/g)].map((m) => [m[1], m[2]]));
  const mine = pins(ciWorkflow());
  assert.deepEqual(Object.keys(mine).sort(), ['actions/checkout', 'actions/setup-node']);
  for (const [action, sha] of Object.entries(mine)) assert.equal(sha, pins(own)[action], action);
});

test('maintainingDoc: the ci section and backstop sentence follow the ci setting', () => {
  const on = maintainingDoc({ version: '2.1.0', profile: 'full', ci: 'github' });
  const off = maintainingDoc({ version: '2.1.0', profile: 'full', ci: 'none' });
  assert.match(on, /\.github\/workflows\/agent-docs\.yml/);
  assert.match(on, /required/);
  assert.doesNotMatch(off, /\.github\/workflows\/agent-docs\.yml/);
  assert.match(off, /"ci": "github"/);
  assert.doesNotMatch(on + off, /\{\{[#/]ci\}\}/);
});

test('maintainingDoc: rulesChangedTrailer "off" drops only the Rules-Changed bullet', () => {
  const req = maintainingDoc({ version: '2.2.0', profile: 'full' });
  const off = maintainingDoc({ version: '2.2.0', profile: 'full', trailer: 'off' });
  const bullet = req.split('\n').find((l) => l.startsWith('- `Rules-Changed:'));
  assert.ok(bullet);
  assert.equal(off, req.replace(`${bullet}\n`, ''));
  assert.match(off, /Docs-Reviewed:/);
  const liteOff = maintainingDoc({ version: '2.2.0', profile: 'lite', trailer: 'off' });
  assert.doesNotMatch(liteOff, /Rules-Changed:|\{\{/);
});

test('maintainingDoc: every heading keeps a blank line before it in every profile and trailer setting', () => {
  for (const profile of ['full', 'lite']) {
    for (const trailer of ['required', 'off']) {
      const t = maintainingDoc({ version: '2.2.0', profile, trailer });
      assert.doesNotMatch(t, /[^\n]\n## /, `${profile}/${trailer}`);
    }
  }
});

test('maintainingDoc: the guard paragraph names the config.json denials in both profiles', () => {
  for (const profile of ['full', 'lite']) {
    const t = maintainingDoc({ version: '2.2.0', profile });
    for (const w of ['`ci`', '`profile` from `full` to `lite`', '`rulesChangedTrailer`', '`staleness`', '`referenceCheck`', 'from `tools`']) {
      assert.ok(t.includes(w), `${profile}: ${w}`);
    }
  }
});

test('maintainingDoc: each profile and setting renders as its golden fixture, line endings aside', () => {
  for (const [name, args] of Object.entries(CASES)) {
    const want = readFileSync(new URL(`../fixtures/maintaining/${name}.md`, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
    assert.equal(maintainingDoc(args), want, `${name}: rerun node test/kit/fixtures/maintaining/render.mjs --write and review the diff`);
  }
});

const STEPS = `      - run: node .agents/kit/agent-docs.mjs check --staged
      - name: Rules-Changed trailers
        if: github.event_name == 'pull_request'
        env:
          BASE: \${{ github.event.pull_request.base.sha }}
          HEAD_SHA: \${{ github.event.pull_request.head.sha }}
        run: node .agents/kit/agent-docs.mjs commit-msg --range "$BASE..$HEAD_SHA"
      - name: Spoke staleness
        if: github.event_name == 'pull_request'
        env:
          BASE: \${{ github.event.pull_request.base.sha }}
        run: node .agents/kit/agent-docs.mjs stale --base "$BASE"
`;
// Both range steps run on pull requests only: a merge-queue squash commit can drop the PR commits' trailers
// (Rules-Changed:, Docs-Reviewed:), so judging it would fail a pull request the hooks passed.
test('ciWorkflow: check, then the trailer and staleness steps, both on pull requests only', () => {
  assert.ok(ciWorkflow().endsWith(STEPS), ciWorkflow());
});
test('ciWorkflow: full history and a 10-minute timeout', () => {
  const w = ciWorkflow();
  assert.match(w, /persist-credentials: false\n\s+fetch-depth: 0\n/);
  assert.match(w, /timeout-minutes: 10\n/);
});
test('ciWorkflow: shas reach the shell through env, not inline expressions', () => {
  const runs = [...ciWorkflow().matchAll(/^\s+run: (.+)$/gm)].map((m) => m[1]);
  assert.equal(runs.length, 2);
  for (const r of runs) assert.doesNotMatch(r, /\$\{\{/);
});
test('gitHookLines checks for node before running it', () => {
  for (const ci of ['none', 'github']) {
    for (const line of Object.values(gitHookLines('full', ci))) {
      assert.ok(!line.includes('\n'));
      assert.match(line, /^if \[ -f \.agents\/kit\/agent-docs\.mjs \]; then if command -v node >\/dev\/null 2>&1; then node /);
      assert.ok(line.endsWith('fi # agent-docs'));
    }
  }
});
test('without ci the node-missing branch fails closed with a fix-it message', () => {
  const line = gitHookLines('lite')['pre-commit'];
  assert.equal(line, gitHookLines('lite', 'none')['pre-commit']);
  assert.match(line, /node is not on PATH; install Node 22\+ or run git from a shell where node is on PATH" >&2; exit 1; fi;/);
});
test('with ci github the node-missing branch warns and continues', () => {
  const line = gitHookLines('lite', 'github')['pre-commit'];
  assert.match(line, /the agent-docs CI workflow re-runs them on the pull request" >&2; fi;/);
  assert.doesNotMatch(line, /node is not on PATH[^;]*" >&2; exit 1/);
});
