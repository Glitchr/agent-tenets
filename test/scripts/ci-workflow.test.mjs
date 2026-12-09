import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { jobBlock } from './workflow-text.mjs';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), 'utf8');
const ci = read('.github/workflows/ci.yml');
const ruleset = JSON.parse(read('.github/rulesets/main.json'));

const rule = (type) => ruleset.rules.find((r) => r.type === type);
test('the ruleset requires the ci context from GitHub Actions, up to date', () => {
  const p = rule('required_status_checks').parameters;
  assert.deepEqual(p.required_status_checks, [{ context: 'ci', integration_id: 15368 }]);
  assert.equal(p.strict_required_status_checks_policy, true);
});
test('the ruleset blocks deletion and force-push and allows rebase merges only', () => {
  assert.ok(rule('deletion') && rule('non_fast_forward'));
  const p = rule('pull_request').parameters;
  assert.deepEqual(p.allowed_merge_methods, ['rebase']);
  assert.equal(p.required_approving_review_count, 0);
  assert.equal(ruleset.bypass_actors, undefined);
});
test('triggers: pull_request only', () => {
  assert.match(ci, /^on:\s*\n\s+pull_request:\s*$/m);
  assert.doesNotMatch(ci, /^\s+(push|workflow_dispatch):/m);
});
test('the workflow keeps read-only token permissions', () => {
  assert.match(ci, /^permissions:\s*\n\s+contents:\s*read\s*$/m);
});
test('a job with id ci exists and is not renamed', () => {
  const block = jobBlock(ci, 'ci');
  assert.ok(block, 'job ci missing');
  assert.ok(!/^\s{4}name:/m.test(block) || /^\s{4}name:\s*ci\s*$/m.test(block));
});
test('the ci job always runs and depends on test and hooks', () => {
  const block = jobBlock(ci, 'ci');
  assert.match(block, /if:\s*\$\{\{\s*always\(\)\s*\}\}/);
  assert.match(block, /needs:\s*\[\s*test,\s*hooks\s*\]/);
  assert.match(block, /node scripts\/ci\/gate\.mjs/);
  assert.match(block, /NEEDS:\s*\$\{\{\s*toJSON\(needs\)\s*\}\}/);
});
test('hooks fetches full history and runs both re-checks with a failing range step', () => {
  const block = jobBlock(ci, 'hooks');
  assert.match(block, /fetch-depth:\s*0/);
  assert.match(block, /agent-docs\.mjs check --staged/);
  assert.match(block, /RANGE=\$\(node scripts\/ci\/commit-range\.mjs\)/);
  assert.doesNotMatch(block, /<\s*<\(/);
  assert.match(block, /npx --no -- commitlint --from "\$BASE" --to "\$HEAD"/);
});
test('hooks refuses autosquash commits after commitlint', () => {
  const block = jobBlock(ci, 'hooks');
  assert.match(block, /node scripts\/ci\/no-fixups\.mjs "\$BASE" "\$HEAD"/);
});
test('the commitlint step fails fast, and the cancelled-run red is explained above concurrency', () => {
  const block = jobBlock(ci, 'hooks');
  assert.match(block, /run: \|\n\s+set -euo pipefail\n\s+RANGE=/);
  const lines = ci.split('\n');
  const i = lines.indexOf('concurrency:');
  assert.ok(i > 0, 'concurrency: missing');
  assert.equal(lines[i - 1], "# A newer push cancels a superseded run; its ci job (if: always()) then shows red on the old commit, as expected.");
});
