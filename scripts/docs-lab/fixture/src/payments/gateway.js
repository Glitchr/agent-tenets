export async function charge(client, { orderId, amountCents, token }) {
  const res = await client.post('/charges', { amount: amountCents, source: token }, { idempotencyKey: `charge-${orderId}` });
  if (res.status === 'declined') return { ok: false, reason: res.decline_code };
  return { ok: true, chargeId: res.id };
}
