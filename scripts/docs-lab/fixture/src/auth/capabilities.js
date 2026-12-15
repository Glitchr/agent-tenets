// Capabilities a session can hold, and the capability each route needs.
export const CAPABILITIES = ['orders.read', 'orders.write'];

export const ROUTE_CAPABILITIES = {
  'GET /orders': 'orders.read',
  'GET /orders/:id': 'orders.read',
  'POST /orders': 'orders.write',
  'POST /orders/:id/cancel': 'orders.write',
};

export const ROLE_CAPABILITIES = {
  viewer: ['orders.read'],
  agent: ['orders.read', 'orders.write'],
};
