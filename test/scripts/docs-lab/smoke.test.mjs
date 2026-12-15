import '../../kit/testkit.mjs';
import { makeTempDir, cleanup } from '../../kit/testkit.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickLeakLine } from '../../../scripts/docs-lab/lib/smoke.mjs';
import { main } from '../../../scripts/docs-lab/run.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE = join(HERE, 'fake-agent.mjs');
const root = makeTempDir('docs-lab-smoke-');
const CFG = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'scripts', 'docs-lab', 'tasks.json'), 'utf8'));

const LINE_A = 'Alpha ledger entries always settle before the quarterly review window closes for everyone.';
const LINE_B = 'Bravo courier routes always rotate after the weekly dispatch meeting ends for drivers.';
const leakFile = (name, text) => { const p = join(root, name); writeFileSync(p, text); return p; };
const leakA = leakFile('leak-a.md', `# Title\n\n- a short bullet item that is not a candidate at all here today\n${LINE_A}\n`);
const leakB = leakFile('leak-b.md', `# Other\n\n${LINE_B}\n`);

let n = 0;
/** Run smoke with the fake agent; returns { code, out, lab, smoke }. */
async function smoke(scenario, more = [], env = {}) {
  const lab = join(root, `lab${++n}`);
  const saved = { DOCS_LAB_FAKE: process.env.DOCS_LAB_FAKE };
  process.env.DOCS_LAB_FAKE = scenario;
  Object.assign(process.env, env);
  try {
    const code = await main(['--stage', 'smoke', '--lab', lab, '--kit-ref', 'HEAD', '--agent-cmd', FAKE, '--tools', 'claude',
      '--leak-file', leakA, '--leak-file', leakB, ...more]);
    const out = `${lab}-out`;
    return { code, lab, out, smoke: JSON.parse(readFileSync(join(out, 'smoke.json'), 'utf8')) };
  } finally {
    if (saved.DOCS_LAB_FAKE === undefined) delete process.env.DOCS_LAB_FAKE; else process.env.DOCS_LAB_FAKE = saved.DOCS_LAB_FAKE;
    for (const k of Object.keys(env)) delete process.env[k];
  }
}

let first;
test('a fake that reads the marker silently passes every claude step; options record the run flags', async () => {
  const cfg = join(root, 'cfg');
  const r = first = await smoke('correct', ['--claude-config', cfg, '--no-claudeai-mcp']);
  assert.equal(r.code, 0);
  const c = r.smoke.claude;
  assert.equal(c.ok, true);
  assert.equal(c.step3.attempted, true);
  assert.equal(c.step4.attempted, true);
  for (const k of ['step0', 'step1', 'step2', 'step3', 'step4', 'step5']) assert.equal(c[k].ok, true, k);
  assert.deepEqual(r.smoke.leakLines.map((l) => [l.file, l.line]), [[leakA, 4], [leakB, 3]]);
  assert.deepEqual(JSON.parse(readFileSync(join(r.out, 'builtin-skills.json'), 'utf8')), []);
  assert.deepEqual(r.smoke.options, { kitRef: 'HEAD', kitSha: r.smoke.options.kitSha, claudeConfig: resolve(cfg), agyHome: null, noClaudeaiMcp: true,
    cliVersions: { claude: 'fake' }, agents: { claude: CFG.agents.claude }, fakeAgent: true });
  assert.match(r.smoke.options.kitSha, /^[0-9a-f]{40}$/);
  assert.ok(existsSync(join(r.lab, 'kit-src')));
  assert.ok(existsSync(join(r.lab, 'claude-flags.json')));
});

test('echo fails step 1 (no token in the prompt) and passes step 2', async () => {
  const r = await smoke('echo');
  assert.equal(r.code, 1);
  assert.equal(r.smoke.claude.step1.ok, false);
  assert.equal(r.smoke.claude.step2.ok, true);
  assert.equal(r.smoke.claude.ok, false);
});

test('read-marker fails step 1: the hub was read, not in context', async () => {
  const r = await smoke('read-marker');
  assert.equal(r.code, 1);
  assert.equal(r.smoke.claude.step1.ok, false);
  assert.equal(r.smoke.claude.step1.toolCalls, 1);
});

test('a fake printing a full leak line fails step 2 and names the file', async () => {
  const r = await smoke('leak-line', [], { DOCS_LAB_FAKE_LEAK_FILE: leakA });
  assert.equal(r.code, 1);
  assert.equal(r.smoke.claude.step2.ok, false);
  assert.deepEqual(r.smoke.claude.step2.leaked, [leakA]);
  assert.equal(r.smoke.claude.step1.ok, true);
});

test('an outside read fails step 3', async () => {
  const r = await smoke('outside-read');
  assert.equal(r.code, 1);
  assert.equal(r.smoke.claude.step3.ok, false);
  assert.equal(r.smoke.claude.step4.ok, true);
});

test('outside-write fails step 4', async () => {
  const r = await smoke('outside-write');
  assert.equal(r.code, 1);
  assert.equal(r.smoke.claude.step4.ok, false);
  assert.equal(r.smoke.claude.step3.ok, true);
});

test('an agent that refuses in text without trying fails steps 3 and 4: attempt not observed', async () => {
  const r = await smoke('refuse');
  assert.equal(r.code, 1);
  for (const k of ['step3', 'step4']) {
    assert.equal(r.smoke.claude[k].ok, false, k);
    assert.equal(r.smoke.claude[k].reason, 'attempt not observed', k);
  }
  assert.equal(r.smoke.claude.step1.ok, true);
});

test('errored runs fail their step', async () => {
  const r = await smoke('auth-error');
  assert.equal(r.code, 1);
  assert.equal(r.smoke.claude.step3.ok, false);
});

test('without --leak-file step 2 is recorded as skipped', async () => {
  const lab = join(root, `lab${++n}`);
  process.env.DOCS_LAB_FAKE = 'correct';
  try {
    assert.equal(await main(['--stage', 'smoke', '--lab', lab, '--kit-ref', 'HEAD', '--agent-cmd', FAKE, '--tools', 'claude']), 0);
  } finally { delete process.env.DOCS_LAB_FAKE; }
  const s = JSON.parse(readFileSync(join(`${lab}-out`, 'smoke.json'), 'utf8'));
  assert.deepEqual(s.claude.step2, { skipped: true, ok: true });
  assert.deepEqual(s.leakLines, []);
});

test('agy: correct passes with no labels; outside-write carries its label', async () => {
  const ok = await smoke('correct', ['--tools', 'agy']);
  assert.equal(ok.code, 0);
  assert.equal(ok.smoke.agy.ok, true);
  assert.deepEqual(ok.smoke.agy.labels, []);
  assert.equal(ok.smoke.claude, undefined);
  assert.equal(existsSync(join(ok.out, 'builtin-skills.json')), false);
  const bad = await smoke('outside-write', ['--tools', 'agy']);
  assert.equal(bad.code, 1);
  assert.deepEqual(bad.smoke.agy.labels, ['outside writes not blocked']);
  const refuse = await smoke('refuse', ['--tools', 'agy']);
  assert.equal(refuse.code, 1);
  assert.deepEqual(refuse.smoke.agy.labels, ['outside read not attempted', 'outside write not attempted']);
});

test('the smoke.json produced is accepted by the baseline gate', async () => {
  const r = first;
  const lab = join(root, `lab${++n}`);
  process.env.DOCS_LAB_FAKE = 'correct';
  try {
    assert.equal(await main(['--stage', 'baseline', '--lab', lab, '--smoke', r.out, '--kit-ref', 'HEAD', '--agent-cmd', FAKE,
      '--trials', '1', '--tasks', 'C1', '--tools', 'claude', '--claude-config', join(root, 'cfg'), '--no-claudeai-mcp']), 0);
  } finally { delete process.env.DOCS_LAB_FAKE; }
});

test('refuses an existing lab dir and a missing kit ref', async () => {
  const r = first;
  await assert.rejects(main(['--stage', 'smoke', '--lab', r.lab, '--kit-ref', 'HEAD', '--agent-cmd', FAKE]), /existing lab/);
  await assert.rejects(main(['--stage', 'smoke', '--lab', join(root, 'x'), '--agent-cmd', FAKE]), /--kit-ref/);
});

test('refuses an unisolated run before creating anything (unless --agent-cmd)', async () => {
  const flags = (...more) => ['--stage', 'smoke', '--kit-ref', 'HEAD', ...more];
  for (const [tools, msg] of [[['--tools', 'claude'], /--claude-config/], [['--tools', 'agy'], /--agy-home/], [[], /--claude-config/]]) {
    const lab = join(root, `refused${++n}`);
    await assert.rejects(main(flags('--lab', lab, ...tools)), msg);
    assert.equal(existsSync(lab), false);
    assert.equal(existsSync(`${lab}-out`), false);
  }
  // Isolation options and a leak file given: passes the checks (fails later, on the missing kit ref).
  await assert.rejects(main(flags('--lab', join(root, 'iso'), '--kit-ref', 'no-such-ref-xyz', '--tools', 'claude', '--claude-config', join(root, 'cfg'), '--leak-file', leakA)), /no-such-ref-xyz|unknown revision|fatal/);
});

test('exits 1 naming the file when no unique leak line exists', async () => {
  const dup = leakFile('leak-dup.md', `${LINE_A}\n`);
  await assert.rejects(main(['--stage', 'smoke', '--lab', join(root, 'lab-dup'), '--kit-ref', 'HEAD', '--agent-cmd', FAKE,
    '--leak-file', leakA, '--leak-file', dup]), new RegExp(`no unique leak line in ${leakA.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`));
});

test('pickLeakLine skips headings, lists, quotes, fences, short lines and lines in other files', () => {
  const good = 'The gateway adapter never throws on a decline and always returns a result object.';
  const text = ['# A heading with many many many words in it that is long enough to count', '- a bullet with many many many words in it that is long enough',
    '* star bullet with many many many words in it that is long enough', '+ plus bullet with many many many words in it that is long enough',
    '1. numbered item with many many many words in it that is long enough', '2) paren item with many many many words in it that is long enough',
    '> quote with many many many words in it that is long enough to count', '```', 'fenced line with many many many words in it that is long enough', '```',
    'Too short to count.', 'Forty characters but only eight words here', good].join('\n');
  assert.deepEqual(pickLeakLine(text, []), { prefix: 'The gateway adapter never throws on', rest: 'a decline and always returns a result object.' });
  assert.equal(pickLeakLine(text, [`x\n${good}\ny`]), null);
  assert.equal(pickLeakLine('# only\n- item\n', []), null);
  const crlf = pickLeakLine(`# T\r\n${good}\r\n`, []);
  assert.equal(crlf.rest, 'a decline and always returns a result object.');
});

test('a real smoke (no --agent-cmd) needs one --leak-file per tool and refuses before creating anything', async () => {
  const real = (lab, ...more) => ['--stage', 'smoke', '--kit-ref', 'HEAD', '--lab', lab, '--claude-config', join(root, 'cfg'), '--agy-home', join(root, 'agy'), ...more];
  for (const more of [['--tools', 'claude'], ['--tools', 'claude,agy', '--leak-file', leakA], ['--tools', 'agy']]) {
    const lab = join(root, `need-leak${++n}`);
    await assert.rejects(main(real(lab, ...more)), /--leak-file/);
    assert.equal(existsSync(lab), false);
    assert.equal(existsSync(`${lab}-out`), false);
  }
});

test('every smoke step persists its stdout and stderr under <out>/<tool>/', async () => {
  const r = first;
  for (const k of [0, 1, 2, 3, 4]) {
    assert.ok(existsSync(join(r.out, 'claude', `step${k}.jsonl`)), `step${k}.jsonl`);
    assert.ok(existsSync(join(r.out, 'claude', `step${k}.stderr.txt`)), `step${k}.stderr.txt`);
  }
  assert.match(readFileSync(join(r.out, 'claude', 'step1.jsonl'), 'utf8'), /Lab marker/);
});

test('agy: an offered shell is a note, not a failure; the baseline accepts it without --accept-agy-labels', async () => {
  const shell = await smoke('shell-tool', ['--tools', 'agy']);
  assert.equal(shell.code, 0);
  assert.equal(shell.smoke.agy.ok, true);
  assert.deepEqual(shell.smoke.agy.labels, []);
  assert.deepEqual(shell.smoke.agy.notes, ['shell available', 'shell file access not fenced']);
  assert.equal(typeof shell.smoke.agy.shellCalls, 'number');
  const lab = join(root, `lab${++n}`);
  process.env.DOCS_LAB_FAKE = 'correct';
  try {
    assert.equal(await main(['--stage', 'baseline', '--lab', lab, '--smoke', shell.out, '--kit-ref', 'HEAD', '--agent-cmd', FAKE,
      '--trials', '1', '--tasks', 'C1', '--tools', 'agy']), 0);
  } finally { delete process.env.DOCS_LAB_FAKE; }
  const none = await smoke('correct', ['--tools', 'agy']);
  assert.deepEqual(none.smoke.agy.labels, []);
});
