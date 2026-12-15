const SENSITIVE = new Set(['password', 'token', 'card_number', 'email']);

export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SENSITIVE.has(k) ? '[redacted]' : redact(v)]));
  }
  return value;
}
