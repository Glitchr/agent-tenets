export const TEMPLATES = {
  order_placed: (o) => `Order ${o.id} received. Total: ${(o.total_cents / 100).toFixed(2)}`,
  order_shipped: (o) => `Order ${o.id} is on its way.`,
  payment_failed: (o) => `Payment for order ${o.id} failed. Please retry.`,
};
