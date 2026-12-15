import { getOrder, listOrders, createOrder, cancelOrder } from './orders.js';

// key is "METHOD pattern"; auth/capabilities.js maps the same keys to capabilities.
export const ROUTES = [
  { key: 'GET /orders', handler: listOrders },
  { key: 'GET /orders/:id', handler: getOrder },
  { key: 'POST /orders', handler: createOrder },
  { key: 'POST /orders/:id/cancel', handler: cancelOrder },
];

export function matchRoute(method, url) {
  const path = url.split('?')[0].replace(/\/$/, '') || '/';
  for (const route of ROUTES) {
    const [m, pattern] = route.key.split(' ');
    if (m !== method) continue;
    const names = [];
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; })}$`);
    const hit = re.exec(path);
    if (hit) return { ...route, params: Object.fromEntries(names.map((n, i) => [n, hit[i + 1]])) };
  }
  return null;
}
