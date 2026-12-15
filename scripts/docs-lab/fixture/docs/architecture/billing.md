---
covers:
  - "src/billing/**"
---
# Billing

How charges are grouped into daily invoices and how tax is applied. Moving money is
[payments.md](payments.md); this subsystem only decides which invoice day a charge belongs to.

## Public surface

| File | Purpose |
| --- | --- |
| `src/billing/cutoff.js` | `BILLING_TZ`, `CUTOFF_HOUR`, `CUTOFF_MINUTE`, `invoiceDay(date)` |
| `src/billing/invoices.js` | `buildInvoice(customerId, charges)`: one invoice row per invoice day |
| `src/billing/tax.js` | `TAX_RATE_BP` (2300) and `withTax(netCents)` |

## The daily cutoff

Invoices close at 23:59 in the billing zone `Europe/Lisbon` (`BILLING_TZ`). A charge made at or before
23:59 local time belongs to that calendar day; one made later belongs to the next day's invoice. The
check is on the local hour and minute: `hour > 23`, or `hour === 23 && minute > 59`.

## How it works

1. `buildInvoice` runs `invoiceDay` on each charge's `at` timestamp and groups charges by the result.
2. Days are sorted ascending; each row sums `amount_cents` and passes the total to `withTax`.
3. `withTax` adds `TAX_RATE_BP` basis points (23.00 %), rounded to whole cents, and returns `net_cents`, `tax_cents` and `gross_cents`.

## Gotchas

- The cutoff zone is a constant, not a setting; the zone in [settings.md](settings.md) does not affect it.
- `invoiceDay` formats with `Intl.DateTimeFormat` and `hourCycle: 'h23'`; on a daylight-saving change day the local clock repeats or skips an hour, and the cutoff follows the local clock.
- Reporting groups by UTC date, so a daily report and an invoice day can differ near midnight.
