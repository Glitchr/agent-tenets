// Golden renders of the maintaining doc, one per argument set. After a template change, run
// `node test/kit/fixtures/maintaining/render.mjs --write` and review the fixture diff before committing
// (`--write <dir>` writes to another directory). The fixtures carry the generated marker, so the guard
// denies hand edits: this script is how they change.
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { maintainingDoc } from '../../../../skills/agent-docs/kit/lib/generate.mjs';

export const CASES = {
  full: { version: 'X', profile: 'full' },
  lite: { version: 'X', profile: 'lite' },
  'full-trailer-off': { version: 'X', profile: 'full', trailer: 'off' },
  'full-ci': { version: 'X', profile: 'full', ci: 'github' },
};

// Importing CASES writes nothing, and neither does a run without --write (a bare `node --test`
// runs this file as its entry module with no arguments).
// Node gives import.meta.url the real path but leaves argv[1] as typed, so compare real paths: a run
// through a junction or symlinked directory is still a direct run.
const entry = process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
const flag = process.argv.indexOf('--write');
if (entry && flag !== -1) {
  const out = process.argv[flag + 1] ?? fileURLToPath(new URL('.', import.meta.url));
  mkdirSync(out, { recursive: true });
  for (const [name, args] of Object.entries(CASES)) writeFileSync(join(out, `${name}.md`), maintainingDoc(args));
}
