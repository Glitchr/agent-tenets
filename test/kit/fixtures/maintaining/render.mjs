// Golden renders of the maintaining doc, one per argument set. After a template change, run
// `node test/kit/fixtures/maintaining/render.mjs` and review the fixture diff before committing.
// The fixtures carry the generated marker, so the guard denies hand edits: this script is how they change.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { maintainingDoc } from '../../../../skills/agent-docs/kit/lib/generate.mjs';

export const CASES = {
  full: { version: 'X', profile: 'full' },
  lite: { version: 'X', profile: 'lite' },
  'full-trailer-off': { version: 'X', profile: 'full', trailer: 'off' },
  'full-ci': { version: 'X', profile: 'full', ci: 'github' },
};

// Importing CASES writes nothing: only a direct run rewrites the fixtures.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [name, args] of Object.entries(CASES)) {
    writeFileSync(new URL(`${name}.md`, import.meta.url), maintainingDoc(args));
  }
}
