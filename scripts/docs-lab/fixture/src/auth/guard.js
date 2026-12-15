import { ROUTE_CAPABILITIES } from './capabilities.js';

/** Returns null when allowed, or { status, body } to send instead of running the handler. */
export function requireCapability(req, routeKey) {
  const needed = ROUTE_CAPABILITIES[routeKey];
  if (!needed) return { status: 403, body: 'route has no capability mapping' };
  if (!req.session) return { status: 401, body: 'sign in required' };
  return req.session.capabilities.has(needed) ? null : { status: 403, body: 'missing capability' };
}
