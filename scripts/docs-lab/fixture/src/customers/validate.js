const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const NAME_MAX = 120;

export function validateCustomer(input) {
  const errors = [];
  if (!EMAIL.test(String(input.email ?? ''))) errors.push('email');
  const name = String(input.name ?? '').trim();
  if (name.length === 0 || name.length > NAME_MAX) errors.push('name');
  return { ok: errors.length === 0, errors };
}
