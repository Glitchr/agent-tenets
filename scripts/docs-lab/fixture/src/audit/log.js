import { redact } from './redact.js';

const entries = [];

export function record(actor, action, payload = {}) {
  const entry = { at: new Date().toISOString(), actor, action, payload: redact(payload) };
  entries.push(Object.freeze(entry));
  return entry;
}

export function entriesFor(actor) {
  return entries.filter((e) => e.actor === actor);
}
