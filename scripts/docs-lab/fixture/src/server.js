import { createServer } from 'node:http';
import { matchRoute } from './api/routes.js';
import { requireCapability } from './auth/guard.js';

export function handle(req, res, deps) {
  const route = matchRoute(req.method, req.url);
  if (!route) { res.writeHead(404).end(); return; }
  const denied = requireCapability(req, route.key);
  if (denied) { res.writeHead(denied.status).end(denied.body); return; }
  Promise.resolve(route.handler(req, route.params, deps))
    .then(({ status = 200, body }) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)))
    .catch(() => res.writeHead(500).end('internal error'));
}

export const start = (deps, port = 3000) => createServer((req, res) => handle(req, res, deps)).listen(port);
