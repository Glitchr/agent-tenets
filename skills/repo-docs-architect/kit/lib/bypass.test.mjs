import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bypassReason } from './bypass.mjs';

const ctx = { hooksPath: '.githooks' };
const deny = [
  'git commit --no-verify -m x',
  'git commit --no-veri -m x',
  'git push --no-verify',
  'git commit -nm "x"',
  'git commit -n',
  'git -c core.hooksPath=/dev/null commit',
  'HUSKY=0 git push',
  '$env:HUSKY=0; git push',
  "$env:HUSKY = '0'; git commit -m x",
  '$env:HUSKY="0"; git push',
  'export HUSKY=0 && git commit -m x',
  'env HUSKY=0 git commit -m x',
  'git config --unset core.hooksPath',
  'git config core.hooksPath /tmp/h',
  'git config --global core.hooksPath ""',
  'echo hi; git commit "--no-verify" -m x',
  "bash -c 'git commit --no-verify -m x'",
  'git -C sub commit --no-verify',
];
const allow = [
  'git commit -m "fix: block --no-verify"',
  'git commit -mnote',
  "git commit -m 'HUSKY=0 is banned' --amend",
  'git commit --message "uses -n and HUSKY=0"',
  'git commit -F msg.txt',
  'git config core.hooksPath',
  'git config --get core.hooksPath',
  'git config core.hooksPath .githooks',
  'git log -n 3',
  'git push',
  'git push -n',
  'HUSKY=1 git push',
  'echo hello && ls',
];

for (const c of deny) test(`denies: ${c}`, () => assert.match(bypassReason(c, ctx) ?? '', /terminal/));
for (const c of allow) test(`allows: ${c}`, () => assert.equal(bypassReason(c, ctx), null));

test('hooksPath equal to the repo hooks path is allowed, anything else is not', () => {
  assert.equal(bypassReason('git config core.hooksPath .husky/_', { hooksPath: '.husky/_' }), null);
  assert.ok(bypassReason('git config core.hooksPath .husky/_', ctx));
});

test('the reason quotes the command for the owner', () => {
  assert.match(bypassReason('git commit --no-verify -m x', ctx), /git commit --no-verify -m x/);
});
