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
  'AGENT_DOCS_TEST_THROW=1 git commit -m x',
  "$env:AGENT_DOCS_TEST_THROW='1'; git commit -m x",
  'export AGENT_DOCS_TEST_THROW=1 && git commit -m x',
  'env AGENT_DOCS_TEST_THROW=1 git commit -m x',
  'git commit -m x AGENT_DOCS_TEST_THROW=1',
  'Set-Item env:AGENT_DOCS_TEST_THROW 1',
  "[Environment]::SetEnvironmentVariable('AGENT_DOCS_TEST_THROW','1')",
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
  'HUSKY=0 git commit -m x',
  'export HUSKY=0',
  "[Environment]::SetEnvironmentVariable('HUSKY','0')",
  "[System.Environment]::SetEnvironmentVariable('HUSKY', '0', 'User')",
  'Set-Item env:HUSKY 0',
  'set HUSKY=0 && git commit -m x',
  'sudo -u root nohup env HUSKY=0 git commit -m x',
  'xargs git commit --no-verify',
  'command git push --no-verify',
  'exec git commit -n',
  'nohup git push --no-verify',
  "sudo bash -c 'git commit --no-verify -m x'",
  'env FOO=1 pwsh -NoProfile -Command git commit --no-verify',
  'GIT_CONFIG_COUNT=1 git commit -m x',
  "export GIT_CONFIG_PARAMETERS=\"'core.hookspath=/x'\"",
  "$env:GIT_CONFIG_KEY_0='core.hooksPath'",
  'git -c alias.ci="commit --no-verify" ci',
  'git -c "alias.ci=commit -n" ci',
  'git config alias.ci "commit --no-verify"',
  'git config core.hooksPath --unset',
  'git commit `\n--no-verify',
  'git commit `\r\n  --no-verify',
  'git commit \\\n--no-verify',
  'git commit ` --no-verify',
  'git commit --no`-verify',
  'cross-env HUSKY=0 git commit -m x',
  'timeout 5 env HUSKY=0 git commit -m x',
  'cross-env GIT_CONFIG_COUNT=1 git commit -m x',
  'git commit --no-ver\\ify',
  'cmd /c git commit --no-ver^ify',
  'git commit ^\n--no-verify',
  "git commit $'--no-verify'",
  'git config alias.ci "!git commit --no-verify"',
  'git config alias.ci "commit -n"',
  'git -c "alias.ci=!git commit --no-verify" ci',
  "$x = [Environment]::SetEnvironmentVariable('HUSKY','0')",
  'Set-Item Env:\\HUSKY 0',
  'New-Item -Path Env: -Name HUSKY -Value 0',
];
const allow = [
  'grep -rn AGENT_DOCS_TEST_THROW kit/',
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
  'grep -rn "HUSKY=0" docs/',
  'rg HUSKY=0',
  'echo GIT_CONFIG_COUNT=1',
  'git -c alias.st=status st',
  'git config alias.st status',
  'grep -rn SetEnvironmentVariable src/',
  'git config alias.lg "log -n 5"',
  'grep -rn "HUSKY=0" docs/ | head',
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
