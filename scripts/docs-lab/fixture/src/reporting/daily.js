export function dailyRevenue(orders) {
  const byDay = new Map();
  for (const o of orders) {
    if (o.status !== 'paid') continue;
    const day = o.created_at.slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + o.total_cents);
  }
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, cents]) => ({ day, cents }));
}
