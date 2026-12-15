---
covers:
  - "src/auth/**"
---
# Auth

Sessions, roles and the capability check that runs before every handler. The routes themselves are in
[orders.md](orders.md).

## Public surface

| File | Purpose |
| --- | --- |
| `src/auth/capabilities.js` | `CAPABILITIES`, `ROUTE_CAPABILITIES`, `ROLE_CAPABILITIES` |
| `src/auth/session.js` | `readSession(req, store)` and `newSession(user, role)`; sessions live 8 hours |
| `src/auth/guard.js` | `requireCapability(req, routeKey)` returns `null` or `{ status, body }` |

### Capabilities

| Capability | Routes that need it |
| --- | --- |
| `orders.read` | `GET /orders`, `GET /orders/:id` |
| `orders.write` | `POST /orders`, `POST /orders/:id/cancel` |

### Roles

| Role | Capabilities |
| --- | --- |
| `viewer` | `orders.read` |
| `agent` | `orders.read`, `orders.write` |

## How it works

1. `readSession` reads the bearer token, looks it up in the session store and returns `{ user, capabilities }`, or `null` when the token is unknown or expired.
2. `requireCapability` looks the route key up in `ROUTE_CAPABILITIES`. No session is a 401; a missing capability is a 403.
3. Decide access by capability, never by comparing the role name.

## Gotchas

- A route key missing from `ROUTE_CAPABILITIES` is denied with 403, so a new route is unusable until it is mapped.
- `CAPABILITIES` is the full list; adding a capability there does not grant it to any role until `ROLE_CAPABILITIES` names it.
- Expired sessions are treated as absent, not as an error.
