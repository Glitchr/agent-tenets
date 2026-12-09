import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cfg = readFileSync(fileURLToPath(new URL('../../.github/dependabot.yml', import.meta.url)), 'utf8');

test('npm only, security updates only, chore prefix', () => {
  assert.match(cfg, /package-ecosystem:\s*["']?npm["']?/);
  assert.doesNotMatch(cfg, /package-ecosystem:\s*["']?github-actions/);  // pins move with kit releases
  assert.match(cfg, /open-pull-requests-limit:\s*0/);
  assert.match(cfg, /prefix:\s*["']?chore["']?/);
  assert.match(cfg, /include:\s*["']?scope["']?/);
});
