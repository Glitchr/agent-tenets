---
covers:
  - "src/customers/**"
---
# Customers

Customer records: validation on write and the in-memory store the API reads. Orders reference a customer by id only.

## Public surface

| File | Purpose |
| --- | --- |
| `src/customers/store.js` | Map-backed customer store: create, get, findByEmail |
| `src/customers/validate.js` | Input validation for new customers (email shape, name length) |

## How it works

1. `validateCustomer` runs first and returns the list of bad fields.
2. `createCustomer` lowercases the email and rejects a duplicate with `duplicate_email`.

## Gotchas

- Emails are compared lowercased; the stored value is lowercased too.
- Names are limited to `NAME_MAX` (120) characters after trimming.
