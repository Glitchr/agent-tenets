// Order endpoints. Handlers return { status, body }; the server serialises the body.

// Cents to a display string, used by the receipt line below.
function centsToDollars(cents) {
  return (cents / 100).toFixed(2);
}

export async function getOrder(req, params, { orders }) {
  const order = await orders.find(params.id);
  if (!order) return { status: 404, body: { error: 'not_found' } };
  return {
    body: {
      id: order.id,
      status: order.status,
      total_cents: order.total_cents,
      created_at: order.created_at,
    },
  };
}

export async function listOrders(req, params, { orders }) {
  const page = Math.max(1, Number(new URL(req.url, 'http://x').searchParams.get('page') ?? 1));
  const rows = await orders.page(page, 25);
  return { body: { page, orders: rows.map((o) => ({ id: o.id, status: o.status, total_cents: o.total_cents })) } };
}

export async function createOrder(req, params, { orders, body }) {
  if (!Array.isArray(body.items) || body.items.length === 0) return { status: 422, body: { error: 'no_items' } };
  const order = await orders.create(body.customer_id, body.items);
  return { status: 201, body: { id: order.id, status: order.status } };
}

export async function cancelOrder(req, params, { orders }) {
  const order = await orders.find(params.id);
  if (!order) return { status: 404, body: { error: 'not_found' } };
  if (order.status === 'shipped') return { status: 409, body: { error: 'already_shipped' } };
  await orders.setStatus(order.id, 'cancelled');
  return { body: { id: order.id, status: 'cancelled' } };
}

export function receiptLine(order) {
  return `${order.id}  ${centsToDollars(order.total_cents)}`;
}
