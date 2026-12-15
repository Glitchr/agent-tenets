export function buildLabel(order, address, carrier, service) {
  return { reference: order.id, carrier, service, to: { name: address.name, line1: address.line1, postcode: address.postcode } };
}
