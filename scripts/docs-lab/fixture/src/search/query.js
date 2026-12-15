import { tokenize, lookup } from './index.js';

export const MAX_RESULTS = 50;

export function search(q) {
  const tokens = tokenize(q);
  if (tokens.length === 0) return [];
  const sets = tokens.map(lookup).sort((a, b) => a.size - b.size);
  const hits = [...sets[0]].filter((id) => sets.every((s) => s.has(id)));
  return hits.slice(0, MAX_RESULTS);
}
