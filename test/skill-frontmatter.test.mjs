// Every skill's frontmatter must satisfy the Agent Skills spec (agentskills.io): a loader may truncate or
// reject a skill whose description runs past 1,024 characters, and it cuts from the end, where the
// "NOT for" exclusions live.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const skillsDir = new URL('../skills/', import.meta.url);

/** The frontmatter fields of a SKILL.md, with `>-` folded scalars joined the way YAML folds them. */
export function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const fields = {};
  let key = null;
  for (const line of m[1].split(/\r?\n/)) {
    const head = /^([a-z][\w-]*):\s*(.*)$/.exec(line);
    if (head) {
      key = head[1];
      fields[key] = /^[>|]-?$/.test(head[2]) ? '' : head[2].replace(/^(['"])(.*)\1$/, '$2');
    } else if (key && /^\s+\S/.test(line)) {
      fields[key] = fields[key] ? `${fields[key]} ${line.trim()}` : line.trim();
    }
  }
  return fields;
}

for (const name of readdirSync(skillsDir)) {
  test(`skills/${name}/SKILL.md frontmatter follows the Agent Skills spec`, () => {
    const fm = frontmatter(readFileSync(new URL(`${name}/SKILL.md`, skillsDir), 'utf8'));
    assert.ok(fm, 'SKILL.md has no frontmatter');
    assert.equal(fm.name, name, 'name must match the directory');
    assert.match(fm.name, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'name: lowercase letters, digits and single hyphens');
    assert.ok(fm.name.length <= 64, `name is ${fm.name.length} characters; the limit is 64`);
    assert.ok(fm.description, 'description is empty');
    assert.ok(fm.description.length <= 1024,
      `description is ${fm.description.length} characters; the limit is 1024`);
    assert.doesNotMatch(fm.description, /[<>]/, 'description must not contain angle brackets');
  });
}
