---
covers:
  - "src/search/**"
---
# Search

A small inverted index over order and customer text, and the query parser in front of it.

## Public surface

| File | Purpose |
| --- | --- |
| `src/search/index.js` | Token to document-id index |
| `src/search/query.js` | Parses a query and intersects the posting sets |

## How it works

1. `tokenize` lowercases and splits on non-alphanumerics, dropping one-character tokens.
2. `search` intersects the posting sets, smallest first, and returns at most `MAX_RESULTS` (50) ids.

## Gotchas

- Every token must match (AND semantics); there is no OR.
- The index lives in memory and is rebuilt on start.
