export const HOLD_MINUTES = 15;
const holds = new Map();

export function reserve(orderId, sku, qty, now = Date.now()) {
  holds.set(orderId, { sku, qty, expiresAt: now + HOLD_MINUTES * 60_000 });
}

export function activeReserved(sku, now = Date.now()) {
  let total = 0;
  for (const h of holds.values()) if (h.sku === sku && h.expiresAt > now) total += h.qty;
  return total;
}
