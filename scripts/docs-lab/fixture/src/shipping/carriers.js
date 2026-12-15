export const CARRIERS = {
  postal: { services: ['ground'], maxKg: 30 },
  courier: { services: ['ground', 'express'], maxKg: 70 },
};

export function supports(carrier, service) {
  return Boolean(CARRIERS[carrier]?.services.includes(service));
}
