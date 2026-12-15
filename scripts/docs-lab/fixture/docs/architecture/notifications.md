---
covers:
  - "src/notifications/**"
---
# Notifications

Email and SMS templates plus the dispatcher that picks a channel per recipient preference.

## Public surface

| File | Purpose |
| --- | --- |
| `src/notifications/templates.js` | Message templates keyed by event name |
| `src/notifications/dispatch.js` | Chooses email or sms and calls the sender |

## How it works

1. `dispatch` renders the template for the event name.
2. The channel is `sms` only when the recipient prefers it and has a phone number; otherwise `email`.

## Gotchas

- An unknown event throws `unknown_event:<name>` instead of sending nothing.
- Templates format totals themselves; they do not share a formatter with the API.
