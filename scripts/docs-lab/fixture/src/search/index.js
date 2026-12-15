const index = new Map();

export function tokenize(text) {
  return String(text).toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);
}

export function addDocument(id, text) {
  for (const token of new Set(tokenize(text))) {
    if (!index.has(token)) index.set(token, new Set());
    index.get(token).add(id);
  }
}

export function lookup(token) {
  return index.get(token) ?? new Set();
}
