export const TAX_RATE_BP = 2300; // 23.00 %, in basis points

export function withTax(netCents) {
  const tax = Math.round((netCents * TAX_RATE_BP) / 10_000);
  return { net_cents: netCents, tax_cents: tax, gross_cents: netCents + tax };
}
