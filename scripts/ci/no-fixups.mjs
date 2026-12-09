// Refuses autosquash commits (fixup!, squash!, amend!) in a pull request's commit range. commitlint
// ignores them by default (@commitlint/is-ignored), so without this step they could reach main.
// Local `git commit --fixup` stays fine: only the range CI checks is judged. Fails closed.
import { isEntry } from './is-entry.mjs';
import { git } from '../../skills/agent-docs/kit/lib/git.mjs';

// Exactly commitlint's default ignore for these three prefixes.
const AUTOSQUASH = /^(amend|fixup|squash)!/;

export function fixupSubjects(subjects) {
  return subjects.filter((s) => AUTOSQUASH.test(s));
}

if (isEntry(import.meta.url)) {
  try {
    const [base, head] = process.argv.slice(2);
    if (!base || !head) throw new Error('no-fixups: usage: no-fixups.mjs <base> <head>');
    const subjects = git(process.cwd(), ['log', '--format=%s', `${base}..${head}`]).split('\n').filter(Boolean);
    const hits = fixupSubjects(subjects);
    for (const s of hits) process.stderr.write(`ci: autosquash commit "${s}" must be squashed before merging\n`);
    if (hits.length) process.exitCode = 1;
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  }
}
