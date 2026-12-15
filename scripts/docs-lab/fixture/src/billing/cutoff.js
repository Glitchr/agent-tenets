// Invoices close once a day. A charge made after the cutoff lands on the next day's invoice.
export const BILLING_TZ = 'Europe/Lisbon';
export const CUTOFF_HOUR = 23;
export const CUTOFF_MINUTE = 59;

function localParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/** The invoice day (YYYY-MM-DD, billing-zone local) a charge made at `date` belongs to. */
export function invoiceDay(date) {
  const p = localParts(date, BILLING_TZ);
  const day = `${p.year}-${p.month}-${p.day}`;
  const afterCutoff = Number(p.hour) > CUTOFF_HOUR || (Number(p.hour) === CUTOFF_HOUR && Number(p.minute) > CUTOFF_MINUTE);
  return afterCutoff ? nextDay(day) : day;
}

function nextDay(day) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
