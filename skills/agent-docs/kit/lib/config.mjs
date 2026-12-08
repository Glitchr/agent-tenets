// Config for the kit: defaults plus validation of `.agents/kit/config.json`. Pure: the caller reads the file.
import { readFileSync } from 'node:fs';
import { ConfigError } from './errors.mjs';

const CONFIG_PATH = '.agents/kit/config.json';
const kitVersion = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();

export const DEFAULT_CONFIG = Object.freeze({
  kitVersion,
  profile: 'full',
  tools: ['claude-code', 'agy', 'codex'],
  budget: { maxLines: 200, maxBytes: 23900, warnBytes: 22000, codexChainBytes: 32768 },
  vendored: ['node_modules/', 'vendor/', 'dist/', '.venv/'],
  lawSections: [],
  lawLineMaxChars: 300,
  staleness: 'warn',
  referenceCheck: 'warn',
  referenceAllowlist: [],
  ci: 'none',
  rulesChangedTrailer: 'required',
});

const fail = (what) => new ConfigError(`fix \`${CONFIG_PATH}\`: ${what}`);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isPositiveNumber = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

const SCALAR_CHECKS = {
  kitVersion: [(v) => typeof v === 'string' && v !== '', 'a non-empty string'],
  profile: [(v) => v === 'lite' || v === 'full', '"lite" or "full"'],
  tools: [isStringArray, 'an array of strings'],
  vendored: [isStringArray, 'an array of strings'],
  lawSections: [isStringArray, 'an array of strings'],
  lawLineMaxChars: [isPositiveNumber, 'a positive number'],
  staleness: [(v) => v === 'warn' || v === 'strict', '"warn" or "strict"'],
  referenceCheck: [(v) => v === 'warn' || v === 'error', '"warn" or "error"'],
  referenceAllowlist: [isStringArray, 'an array of strings'],
  ci: [(v) => v === 'none' || v === 'github', '"none" or "github"'],
  rulesChangedTrailer: [(v) => v === 'required' || v === 'off', '"required" or "off"'],
};

/** Merge `text` (the raw config.json, or null when absent) over the defaults. Throws ConfigError. */
export function parseConfig(text) {
  const out = structuredClone(DEFAULT_CONFIG);
  if (text === null || text === undefined) return out;
  let user;
  try { user = JSON.parse(text); } catch (e) { throw fail(`invalid JSON (${e.message})`); }
  if (!isObject(user)) throw fail('the file must hold a JSON object');
  for (const [key, value] of Object.entries(user)) {
    if (key === 'budget') {
      if (!isObject(value)) throw fail('budget must be an object');
      for (const [bk, bv] of Object.entries(value)) {
        if (!Object.hasOwn(out.budget, bk)) { process.stderr.write(`agent-docs: unknown config key budget.${bk}\n`); continue; }
        if (!isPositiveNumber(bv)) throw fail(`budget.${bk} must be a positive number`);
        out.budget[bk] = bv;
      }
    } else if (Object.hasOwn(SCALAR_CHECKS, key)) {
      const [ok, expected] = SCALAR_CHECKS[key];
      if (!ok(value)) throw fail(`${key} must be ${expected}`);
      out[key] = structuredClone(value);
    } else {
      process.stderr.write(`agent-docs: unknown config key ${key}\n`);
    }
  }
  return out;
}
