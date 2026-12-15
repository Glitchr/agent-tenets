import { DEFAULTS } from './defaults.js';

const overrides = new Map();

export function getSetting(key) {
  if (!(key in DEFAULTS)) throw new Error(`unknown_setting:${key}`);
  return overrides.has(key) ? overrides.get(key) : DEFAULTS[key];
}

export function setSetting(key, value) {
  if (typeof value !== typeof DEFAULTS[key]) throw new Error('bad_type');
  overrides.set(key, value);
}
