export const REFUND_WINDOW_DAYS = 30;

export function refundable(charge, refundedCents, now = Date.now()) {
  const ageDays = (now - Date.parse(charge.created_at)) / 86_400_000;
  if (ageDays > REFUND_WINDOW_DAYS) return 0;
  return Math.max(0, charge.amount - refundedCents);
}
