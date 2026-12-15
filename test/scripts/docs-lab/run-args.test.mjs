import { makeTempDir } from '../../kit/testkit.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseRunArgs } from '../../../scripts/docs-lab/run.mjs';
import { main } from '../../../scripts/docs-lab/run.mjs';

const cwd = resolve('/work/here');

test('defaults', () => {
  const o = parseRunArgs(['--kit-ref', 'HEAD', '--smoke', 's'], cwd);
  assert.equal(o.stage, 'baseline');
  assert.deepEqual(o.tools, ['claude', 'agy']);
  assert.deepEqual(o.tasks, ['M1', 'M2', 'M3', 'C1']);
  assert.equal(o.trials, 5);
  assert.equal(o.acceptAgyLabels, false);
  assert.equal(o.noClaudeaiMcp, false);
  assert.equal(o.dryRun, false);
  assert.deepEqual(o.leakFiles, []);
});

test('--leak-file is repeatable and paths resolve against cwd', () => {
  const o = parseRunArgs(['--kit-ref', 'HEAD', '--dry-run', '--leak-file', 'a.txt', '--leak-file', 'b.txt', '--agent-cmd', 'rel/x.mjs'], cwd);
  assert.deepEqual(o.leakFiles, [resolve(cwd, 'a.txt'), resolve(cwd, 'b.txt')]);
  assert.equal(o.agentCmd, resolve(cwd, 'rel/x.mjs'));
});

test('lists, counts and flags parse', () => {
  const o = parseRunArgs(['--stage', 'smoke', '--kit-ref', 'v1', '--tools', 'claude', '--tasks', 'M1,C1', '--trials', '2',
    '--accept-agy-labels', '--no-claudeai-mcp', '--claude-config', 'cc', '--agy-home', 'ah', '--lab', 'l'], cwd);
  assert.deepEqual(o.tools, ['claude']);
  assert.deepEqual(o.tasks, ['M1', 'C1']);
  assert.equal(o.trials, 2);
  assert.equal(o.kitRef, 'v1');
  assert.equal(o.acceptAgyLabels, true);
  assert.equal(o.noClaudeaiMcp, true);
  assert.equal(o.claudeConfig, resolve(cwd, 'cc'));
  assert.equal(o.agyHome, resolve(cwd, 'ah'));
  assert.equal(o.lab, 'l');
});

test('--kit-ref is required for both stages', () => {
  assert.throws(() => parseRunArgs(['--stage', 'baseline', '--dry-run'], cwd), /--kit-ref/);
  assert.throws(() => parseRunArgs(['--stage', 'smoke'], cwd), /--kit-ref/);
});

test('baseline needs --smoke unless dry-run', () => {
  assert.throws(() => parseRunArgs(['--kit-ref', 'HEAD'], cwd), /--smoke/);
  assert.doesNotThrow(() => parseRunArgs(['--kit-ref', 'HEAD', '--dry-run'], cwd));
  assert.equal(parseRunArgs(['--kit-ref', 'HEAD', '--smoke', 'out'], cwd).smoke, resolve(cwd, 'out'));
});

test('unknown flag and bad values print usage', () => {
  assert.throws(() => parseRunArgs(['--bogus'], cwd), /usage/);
  assert.throws(() => parseRunArgs(['--stage', 'x', '--kit-ref', 'H'], cwd), /usage/);
  assert.throws(() => parseRunArgs(['--kit-ref', 'H', '--dry-run', '--tools', 'gpt'], cwd), /usage/);
  assert.throws(() => parseRunArgs(['--kit-ref', 'H', '--dry-run', '--trials', '0'], cwd), /usage/);
  assert.throws(() => parseRunArgs(['--kit-ref'], cwd), /usage/);
});

test('baseline --dry-run prints the 40-row matrix and creates nothing', async () => {
  const lines = [];
  const orig = console.log;
  console.log = (s) => lines.push(String(s));
  let code;
  try { code = await main(['--stage', 'baseline', '--kit-ref', 'HEAD', '--dry-run', '--lab', resolve('/nonexistent-docs-lab-x/lab')]); }
  finally { console.log = orig; }
  assert.equal(code, 0);
  assert.equal(lines.length, 40);
  assert.equal(lines[0], 'claude M1 0');
  assert.equal(lines[4], 'claude M1 4');
  assert.equal(lines[5], 'claude M2 0');
  assert.equal(lines[20], 'agy M1 0');
  assert.equal(lines[39], 'agy C1 4');
  assert.equal(existsSync(resolve('/nonexistent-docs-lab-x')), false);
});

test('a flag value that looks like a flag is rejected', () => {
  assert.throws(() => parseRunArgs(['--kit-ref', 'HEAD', '--lab', '--dry-run'], cwd), /--lab needs a value/);
  assert.throws(() => parseRunArgs(['--kit-ref', '--dry-run'], cwd), /--kit-ref needs a value/);
});

test('smoke --dry-run prints the plan and creates nothing', async () => {
  const lab = join(makeTempDir('docs-lab-plan-'), 'lab');
  const lines = [];
  const orig = console.log;
  console.log = (s) => lines.push(String(s));
  let code;
  try { code = await main(['--stage', 'smoke', '--kit-ref', 'HEAD', '--dry-run', '--lab', lab, '--tools', 'claude,agy']); }
  finally { console.log = orig; }
  assert.equal(code, 0);
  const text = lines.join('\n');
  assert.match(text, /smoke plan/i);
  assert.ok(text.includes(lab) && text.includes(`${lab}-out`));
  assert.match(text, /claude/); assert.match(text, /agy/);
  assert.match(text, /step 1/); assert.match(text, /step 5/);
  assert.equal(existsSync(lab), false);
  assert.equal(existsSync(`${lab}-out`), false);
});
