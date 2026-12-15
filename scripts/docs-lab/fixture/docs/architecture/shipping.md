---
covers:
  - "src/shipping/**"
---
# Shipping

Carrier list, rate quotes by weight band, and label payloads.

## Public surface

| File | Purpose |
| --- | --- |
| `src/shipping/carriers.js` | Supported carriers and their service levels |
| `src/shipping/rates.js` | Rate quote: base per kg band plus express surcharge |
| `src/shipping/labels.js` | Builds the label payload sent to the carrier |

## How it works

1. `quote` looks the carrier up in `CARRIERS` and rejects a parcel over `maxKg`.
2. The weight band decides the base price in cents; `express` adds `EXPRESS_SURCHARGE_CENTS` (1200).
3. `buildLabel` copies only name, line1 and postcode into the payload.

## Gotchas

- A weight over 30 kg falls into the last band at 3290 cents.
- `postal` has no express service.
