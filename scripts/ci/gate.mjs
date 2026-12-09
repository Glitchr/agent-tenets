// The single required `ci` check: it passes only when every job it needs succeeded. A skipped or
// cancelled job fails it too, and so does an empty `needs`, so a deleted job cannot pass by absence.
import { isEntry } from './is-entry.mjs';

export function gateFailures(needs) {
  const entries = Object.entries(needs ?? {});
  if (entries.length === 0) return ['(no needs)'];
  return entries.filter(([, job]) => job?.result !== 'success').map(([name]) => name);
}

if (isEntry(import.meta.url)) {
  try {
    const failures = gateFailures(JSON.parse(process.env.NEEDS ?? ''));
    for (const name of failures) process.stdout.write(`ci: ${name} did not succeed\n`);
    if (failures.length > 0) process.exitCode = 1;
  } catch (err) {
    process.stderr.write(`ci: cannot read NEEDS (${err.message})\n`);
    process.exitCode = 1;
  }
}
