const onHand = new Map();

export function setStock(sku, qty) {
  if (!Number.isInteger(qty) || qty < 0) throw new Error('bad_quantity');
  onHand.set(sku, qty);
}

export function available(sku, reserved = 0) {
  return Math.max(0, (onHand.get(sku) ?? 0) - reserved);
}
