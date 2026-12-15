---
covers:
  - "src/inventory/**"
---
# Inventory

Stock levels, reservations held by open orders, and the reorder threshold check.

## Public surface

| File | Purpose |
| --- | --- |
| `src/inventory/stock.js` | On-hand quantities per SKU |
| `src/inventory/reservations.js` | Holds stock for an order for 15 minutes |
| `src/inventory/reorder.js` | Flags SKUs at or below their reorder point |

## How it works

1. `reserve` records a hold with an expiry `HOLD_MINUTES` (15) from now.
2. `available` subtracts the active holds from `onHand`; expired holds stop counting without being deleted.
3. `needsReorder` compares the available quantity to the reorder point (default 10).

## Gotchas

- Holds are never deleted on expiry; only `activeReserved` filters them by time.
- `setStock` rejects non-integers and negatives with `bad_quantity`.
