const customers = new Map();

export function createCustomer(input) {
  const email = normalizeEmail(input.email);
  if (findByEmail(email)) throw new Error('duplicate_email');
  const customer = { id: `cus_${customers.size + 1}`, email, name: input.name.trim(), created_at: new Date().toISOString() };
  customers.set(customer.id, customer);
  return customer;
}

export function getCustomer(id) {
  return customers.get(id) ?? null;
}

export function findByEmail(email) {
  for (const c of customers.values()) if (c.email === normalizeEmail(email)) return c;
  return null;
}

function normalizeEmail(email) {
  return String(email).trim().toLowerCase();
}
