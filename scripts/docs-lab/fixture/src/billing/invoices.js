import { invoiceDay } from './cutoff.js';
import { withTax } from './tax.js';

export function buildInvoice(customerId, charges) {
  const byDay = new Map();
  for (const c of charges) {
    const day = invoiceDay(new Date(c.at));
    byDay.set(day, [...(byDay.get(day) ?? []), c]);
  }
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, rows]) => ({
    customer_id: customerId,
    day,
    ...withTax(rows.reduce((sum, c) => sum + c.amount_cents, 0)),
  }));
}
