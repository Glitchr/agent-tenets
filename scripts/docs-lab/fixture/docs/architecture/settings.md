---
covers:
  - "src/settings/**"
---
# Settings

Store-wide settings with defaults and a typed getter.

## Public surface

| File | Purpose |
| --- | --- |
| `src/settings/defaults.js` | Default values for every setting |
| `src/settings/store.js` | Reads and overrides settings |

## How it works

1. `getSetting` returns the override when one exists, otherwise the entry in `DEFAULTS`.
2. `setSetting` rejects a value whose type differs from the default.

## Gotchas

- An unknown key throws `unknown_setting:<key>` on read.
- Defaults: currency `EUR`, 25 orders per page, low-stock alerts on.
