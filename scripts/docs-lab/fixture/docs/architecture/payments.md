---
covers:
  - "src/payments/**"
---
# Payments

Gateway adapter and refund rules. Billing decides when an invoice is due; payments only moves money.

## Public surface

| File | Purpose |
| --- | --- |
| `src/payments/gateway.js` | Charge call with an idempotency key |
| `src/payments/refunds.js` | Refund limits: full or partial, within 30 days |

## How it works

1. `charge` sends the amount in cents with the idempotency key `charge-<orderId>`.
2. `refundable` returns 0 after `REFUND_WINDOW_DAYS` (30), otherwise the unrefunded remainder.

## Gotchas

- A retry of the same order reuses the idempotency key, so a double click cannot double-charge.
- Declines come back as `{ ok: false, reason }`; the function does not throw.
