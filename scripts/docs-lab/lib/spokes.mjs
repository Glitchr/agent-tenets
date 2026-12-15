import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The fixture's spokes as `{ path, covers }`, read with the given kit `frontmatter` parser; spokes without `covers` are dropped. */
export function fixtureSpokes(fixtureDir, frontmatter) {
  const dir = join(fixtureDir, 'docs', 'architecture');
  return readdirSync(dir).map((n) => {
    const covers = frontmatter(readFileSync(join(dir, n), 'utf8')).data?.covers;
    return { path: `docs/architecture/${n}`, covers: Array.isArray(covers) ? covers : [] };
  }).filter((s) => s.covers.length > 0);
}

/** `{ <task id>: [spoke paths] }`: the spokes the extracted kit's `staleSpokes` flags for each task's `referenceChanged`. */
export async function coveringSets({ kitSrc, fixtureDir, tasks }) {
  const lib = join(kitSrc, 'skills', 'agent-docs', 'kit', 'lib');
  const { frontmatter } = await import(pathToFileURL(join(lib, 'text.mjs')).href);
  const { staleSpokes } = await import(pathToFileURL(join(lib, 'stale.mjs')).href);
  const spokes = fixtureSpokes(fixtureDir, frontmatter);
  return Object.fromEntries(tasks.map((t) => [t.id, staleSpokes({ changed: t.referenceChanged, spokes, reviewed: [] }).sort()]));
}
