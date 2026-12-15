---
covers:
  - "src/reporting/**"
---
# Reporting

Daily revenue roll-ups and the CSV writer used by scheduled exports.

## Public surface

| File | Purpose |
| --- | --- |
| `src/reporting/daily.js` | Sums paid orders per calendar day |
| `src/reporting/export.js` | Serialises report rows to CSV |

## How it works

1. `dailyRevenue` keeps only orders whose status is `paid` and groups them by the first ten characters of `created_at`.
2. `toCsv` quotes any cell holding a comma, a double quote or a newline.

## Gotchas

- The day key is the UTC date of `created_at`; it does not use the billing zone.
- Missing columns serialise as empty cells.
