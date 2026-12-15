# Shopfront: Agent Guide

> Read this before writing code. It holds the rules that apply to every task; how each subsystem works
> lives in `docs/architecture/` and is linked below. Load the doc for what you are touching and do not
> re-read the whole codebase.
>
> **The code is the source of truth.** Each doc was written from the real modules and names the files it
> describes. If a doc and the code disagree, the code wins and the doc needs fixing.

Order-management backend for a small web shop: an HTTP API, daily invoicing, stock and shipping, and the
notifications and reports around them. Plain Node modules with no build step.

**Agent tooling:** Claude Code and agy CLI. These rules apply only through a repo-aware agent, not when
pasted into a chat app. agy needs Node on PATH.

## Domains index (start here)

| You're touching… | Read |
| --- | --- |
| Where does a new file go? (repo layout) | [docs/architecture/project-structure.md](docs/architecture/project-structure.md) |
| HTTP routes, order handlers, the response shape of every order endpoint, API errors | [docs/architecture/orders.md](docs/architecture/orders.md) |
| Daily invoice cutoff and billing zone, invoice rows, tax rate | [docs/architecture/billing.md](docs/architecture/billing.md) |
| Sessions, roles, capabilities and which route needs which capability | [docs/architecture/auth.md](docs/architecture/auth.md) |
| Customer records, email normalization, customer input validation | [docs/architecture/customers.md](docs/architecture/customers.md) |
| Stock levels, 15-minute reservations, reorder points | [docs/architecture/inventory.md](docs/architecture/inventory.md) |
| Carriers, weight-band rates, express surcharge, label payloads | [docs/architecture/shipping.md](docs/architecture/shipping.md) |
| Email and SMS templates, channel choice per recipient | [docs/architecture/notifications.md](docs/architecture/notifications.md) |
| Daily revenue roll-ups and CSV export | [docs/architecture/reporting.md](docs/architecture/reporting.md) |
| Gateway charges, idempotency keys, refund window | [docs/architecture/payments.md](docs/architecture/payments.md) |
| Text search over orders and customers | [docs/architecture/search.md](docs/architecture/search.md) |
| Audit entries and what gets redacted before they are written | [docs/architecture/audit.md](docs/architecture/audit.md) |
| Store settings, defaults and typed overrides | [docs/architecture/settings.md](docs/architecture/settings.md) |

Design notes written before a feature shipped are a historical record; the docs above are the current
truth.

## 1. Core stack

- **Runtime:** Node 22, ES modules, no transpiler and no runtime dependencies.
- **Tests:** the built-in runner, run with `npm test`; test files sit next to the module as `<name>.test.js`.
- **Layers:** the HTTP entry in `src/server.js` calls handlers in `src/api/`, which call the subsystem modules; subsystems do not import each other except where their doc says so.
- **Money:** integer cents everywhere inside the system; a dollars string exists only for display.
- **Time:** timestamps are ISO 8601 UTC strings; a local day is computed from a named zone, never from the server clock.

## 2. Conventions

- Keep modules small and named for what they own; a file over about 150 lines is split on first write ([project structure](docs/architecture/project-structure.md)).
- Prefer a named export over a default export so a rename shows up in every importer.
- Search for an existing helper before writing one, and move logic found in two places into a shared module.
- Write comments and error codes in English; error codes are lowercase snake_case such as `not_found`.
- Return errors as `{ status, body: { error } }` from handlers; throw only for programmer errors.
- Format money for display only at the edge, and say in the name when a value is cents (`total_cents`).

## 3. Critical rules

<!-- This heading is in lawSections in .agents/kit/config.json. Each top-level bullet is a law line. -->
- Never accept money as a float: take integer cents at every boundary and name the field with a `_cents` suffix ([orders](docs/architecture/orders.md)).
- Map every new route to a capability in `ROUTE_CAPABILITIES` in the same change; an unmapped route is denied with 403 ([auth](docs/architecture/auth.md)).
- Decide access by capability, never by comparing the role name ([auth](docs/architecture/auth.md)).
- Never log a password, token, card number or email: pass payloads through `redact` before `record` ([audit](docs/architecture/audit.md)).
- Keep audit entries append-only: do not add an update or delete path to `src/audit/log.js` ([audit](docs/architecture/audit.md)).
- Send every charge with the idempotency key `charge-<orderId>` so a retry cannot double-charge ([payments](docs/architecture/payments.md)).
- Make a failed charge return `{ ok: false, reason }` and let the caller decide; the gateway adapter never throws on a decline ([payments](docs/architecture/payments.md)).
- Refuse a refund after the 30-day window and never refund more than the unrefunded remainder ([payments](docs/architecture/payments.md)).
- Compute the invoice day only through `invoiceDay` in `src/billing/cutoff.js`; never slice an ISO date for it ([billing](docs/architecture/billing.md)).
- Round tax once per invoice row with `withTax`, never per line item ([billing](docs/architecture/billing.md)).
- Treat the billing zone as a constant owned by billing, not a user setting ([billing](docs/architecture/billing.md)).
- Lowercase and trim an email before comparing or storing it, and reject a duplicate with `duplicate_email` ([customers](docs/architecture/customers.md)).
- Validate customer input with `validateCustomer` before `createCustomer`; the store does not re-validate ([customers](docs/architecture/customers.md)).
- Count available stock as on-hand minus active reservations, never on-hand alone ([inventory](docs/architecture/inventory.md)).
- Release a reservation by letting it expire; do not delete holds from the map ([inventory](docs/architecture/inventory.md)).
- Reject a parcel above the carrier's `maxKg` with `unsupported_parcel` instead of quoting it ([shipping](docs/architecture/shipping.md)).
- Put only name, line1 and postcode in a label payload; never copy the full customer record ([shipping](docs/architecture/shipping.md)).
- Add a notification as a template in `TEMPLATES`; never build message text inside `dispatch` ([notifications](docs/architecture/notifications.md)).
- Throw on an unknown notification event so a typo fails loudly instead of sending nothing ([notifications](docs/architecture/notifications.md)).
- Group daily reports by the UTC date of `created_at` and say so in the column header ([reporting](docs/architecture/reporting.md)).
- Quote every CSV cell that holds a comma, quote or newline by going through `toCsv` ([reporting](docs/architecture/reporting.md)).
- Require every search token to match (AND) and cap results at `MAX_RESULTS` ([search](docs/architecture/search.md)).
- Add a setting by adding its default to `DEFAULTS` first; reading an unknown key throws ([settings](docs/architecture/settings.md)).
- Keep a setting's type equal to its default's type; `setSetting` rejects anything else ([settings](docs/architecture/settings.md)).
- Add `<name>.test.js` next to a new module in the same change and run `npm test` before reporting done ([project structure](docs/architecture/project-structure.md)).
- After a change, update the docs it affects in the same branch; see [how to maintain these docs](docs/agents/maintaining-agent-docs.md#keep-docs-current).

## 4. Git and workflow

- Write conventional commits in English with a short imperative subject, for example `feat(orders): add a status filter`.
- Commit or push only when asked, and work on a branch, never on `main`.
- Confirm before any destructive action: force-push, `reset --hard`, deleting branches or files.
- Keep one concern per commit; a rename and a behavior change go in separate commits.
- Never commit a secret; credentials come from the environment and never from a file in the repo.

## 5. Agents and skills

Use the Explore agent to find where a change belongs when the Domains index is not enough, and a review
agent before reporting a larger change done. A subagent that edits code follows the same rules as the
main session.

### When a doc and the code disagree

The code wins. Fix the doc in the same branch, state the present behavior in it, and keep corrections
out of the doc text: a doc describes how the system works now, not how it used to work.

### Where detail belongs

A law line is one sentence plus a link. The reason for a rule, the data flow behind it and the list of
files it touches belong in the subsystem doc, so this guide stays short enough to be read in full at the
start of every session. When a rule needs more than a sentence, write the sentence here and the rest
there.

### Review checklist before reporting done

- The change is covered by a test that failed before it and passes now.
- Every new route has a capability, a handler, a route-table row and a documented response.
- Money fields are cents, dates are UTC strings, and zones are named.
- No secret, token or customer email appears in a log line or an audit payload.
- The doc for each subsystem you touched states the new behavior in the present tense.

### Error codes in use

| Code | Status | Raised by |
| --- | --- | --- |
| `not_found` | 404 | order handlers when the id has no row |
| `no_items` | 422 | `createOrder` when the item list is empty |
| `already_shipped` | 409 | `cancelOrder` for a shipped order |
| `duplicate_email` | thrown | `createCustomer` |
| `bad_quantity` | thrown | `setStock` for a non-integer or negative count |
| `unsupported_parcel` | thrown | `quote` for an unknown carrier or an overweight parcel |
| `unknown_event:<name>` | thrown | notification `dispatch` |
| `unknown_setting:<key>` | thrown | `getSetting` |

### Environment

The server reads `PORT` (default 3000) and nothing else from the environment. The payment gateway client,
the order store and the session store are passed in as `deps` by whoever calls `start`, which keeps the
modules free of globals and lets a test hand in fakes. There is no database layer in this repository: the
in-memory stores in each subsystem stand in for it.

### Testing notes

- A test builds its own fakes for `deps`; it never opens a socket.
- Time-dependent functions take `now` or a `Date` as a parameter (`activeReserved`, `refundable`, `invoiceDay`), so a test pins the clock by passing a value rather than patching globals.
- Billing tests pick timestamps around 23:59 in the billing zone and on a daylight-saving change day.
- A handler test asserts the exact JSON body, because clients depend on field names.

### Adding a subsystem

Create `src/<name>/` with two or three small modules, give it a doc in `docs/architecture/<name>.md`
with a `covers:` list naming `src/<name>/**`, add a row to the Domains index above, and add the
directory to the table in the project structure doc. Keep the new directory's public functions free of
imports from other subsystems unless the doc for both says why.

### Versioning and releases

The version in `package.json` follows semver: a new route or response field is a minor release, a
removed or renamed field is a major release, and a bug fix is a patch. Note any change to a response
shape in the commit body so the release notes can pick it up. Clients of the order API read fields by
name, so adding a field is safe and removing one is not.

### Performance notes

The search index and the stores are in memory and rebuilt on start, so startup time grows with the data
set. Keep list endpoints paged (25 rows) and never return an unbounded array from a handler. Reports
walk the order list once per call; cache the result in the caller when a page needs several of them.

### Glossary

| Term | Meaning |
| --- | --- |
| Cents | the integer minor unit of money; one euro or dollar is 100 |
| Invoice day | the calendar day in the billing zone that a charge is billed on |
| Hold | a time-limited stock reservation for an open order |
| Capability | a named permission such as `orders.read`; routes require one |
| Redaction | replacing a sensitive value with `[redacted]` before storing it |
| Idempotency key | a stable key that makes a repeated gateway call a no-op |
| Posting set | the set of document ids that contain one search token |
| Reorder point | the available quantity at or below which a SKU needs restocking |

<!-- agent-docs:begin -->
<!-- agent-docs:end -->
