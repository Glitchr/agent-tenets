# Project structure

Where files live in the shop backend. Each directory under `src/` is one subsystem with its own doc in
this folder; there are no cross-imports except where a doc says so.

| Path | What goes there |
| --- | --- |
| `src/server.js` | HTTP entry: route match, capability check, JSON response |
| `src/api/` | route table and order handlers ([orders.md](orders.md)) |
| `src/auth/` | sessions, roles, capability guard ([auth.md](auth.md)) |
| `src/billing/` | daily cutoff, invoices, tax ([billing.md](billing.md)) |
| `src/customers/` | customer store and validation ([customers.md](customers.md)) |
| `src/inventory/` | stock, reservations, reorder ([inventory.md](inventory.md)) |
| `src/shipping/` | carriers, rates, labels ([shipping.md](shipping.md)) |
| `src/notifications/` | templates and dispatch ([notifications.md](notifications.md)) |
| `src/reporting/` | daily revenue and CSV export ([reporting.md](reporting.md)) |
| `src/payments/` | gateway charge and refunds ([payments.md](payments.md)) |
| `src/search/` | inverted index and query ([search.md](search.md)) |
| `src/audit/` | append-only log and redaction ([audit.md](audit.md)) |
| `src/settings/` | defaults and overrides ([settings.md](settings.md)) |
| `docs/architecture/` | one doc per subsystem, linked from the hub |

New code goes under the subsystem directory it belongs to; a new subsystem gets a directory, a doc here
and a row in the hub's Domains index. Tests sit next to the module as `<name>.test.js` and run with
`npm test`.
