import { CARRIERS } from './carriers.js';

const BAND_CENTS = [[2, 490], [10, 990], [30, 1890]];
export const EXPRESS_SURCHARGE_CENTS = 1200;

export function quote(carrier, service, kg) {
  const spec = CARRIERS[carrier];
  if (!spec || kg > spec.maxKg) throw new Error('unsupported_parcel');
  const band = BAND_CENTS.find(([limit]) => kg <= limit) ?? [null, 3290];
  return band[1] + (service === 'express' ? EXPRESS_SURCHARGE_CENTS : 0);
}
