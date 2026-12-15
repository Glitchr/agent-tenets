---
covers:
  - "src/api/**"
---
# Orders API

The HTTP surface for orders: the route table, the four handlers and the error helpers. Who may call each
route is decided in [auth.md](auth.md); invoicing of the resulting charges is in [billing.md](billing.md).

## Public surface

| File | Purpose |
| --- | --- |
| `src/api/routes.js` | `ROUTES` table (`"METHOD pattern"` keys) and `matchRoute(method, url)` |
| `src/api/orders.js` | handlers `getOrder`, `listOrders`, `createOrder`, `cancelOrder`, plus `receiptLine` |
| `src/api/errors.js` | `ApiError`, `notFound()`, `conflict(code)` |

Helper modules under `src/api/` hold code shared by the handlers.

### Routes

| Route | Handler | Success | Errors |
| --- | --- | --- | --- |
| `GET /orders` | `listOrders` | 200, `{ page, orders }`, 25 per page, `?page=` starts at 1 | none |
| `GET /orders/:id` | `getOrder` | 200, the order object below | 404 `not_found` |
| `POST /orders` | `createOrder` | 201, `{ id, status }` | 422 `no_items` |
| `POST /orders/:id/cancel` | `cancelOrder` | 200, `{ id, status: "cancelled" }` | 404 `not_found`, 409 `already_shipped` |

### `GET /orders/:id` response

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | order id, for example `ord_1042` |
| `status` | string | `pending`, `paid`, `shipped` or `cancelled` |
| `total_cents` | integer | order total in cents, tax included |
| `created_at` | string | ISO 8601 UTC timestamp |

Money crosses the API only as integer cents. The one dollars string is `receiptLine`, which formats a
total for display.

## How it works

1. `src/server.js` calls `matchRoute`, which turns `:name` segments into `params`.
2. The server asks `requireCapability` (see [auth.md](auth.md)) whether the session may run the route key.
3. The handler gets `(req, params, deps)` and returns `{ status, body }`; the server serialises the body as JSON.
4. An unmatched route is a 404 with an empty body; a thrown error is a 500 with the text `internal error`.

## Gotchas

- Add a route in `ROUTES` and in `ROUTE_CAPABILITIES` (auth) together: a route with no capability mapping is rejected with 403.
- `cancelOrder` refuses a shipped order; every other status can be cancelled.
- A trailing slash is stripped before matching, so `/orders/` and `/orders` are the same route.
