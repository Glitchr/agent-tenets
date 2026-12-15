---
covers:
  - "src/audit/**"
---
# Audit

Append-only audit entries and the redaction applied before they are written.

## Public surface

| File | Purpose |
| --- | --- |
| `src/audit/log.js` | Appends entries with actor, action and a redacted payload |
| `src/audit/redact.js` | Masks sensitive keys recursively |

## How it works

1. `record` passes the payload through `redact` before freezing the entry.
2. `redact` walks arrays and objects and replaces any key in `SENSITIVE` with `[redacted]`.

## Gotchas

- Entries are frozen; there is no update or delete.
- `email` is in the sensitive set, so customer emails never reach the log.
