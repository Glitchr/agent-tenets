// The commit range a pull request's CI run checks: base and head SHAs from the event payload.
// ci.yml runs on pull_request only, so any other event is refused rather than guessed at.
import { readFileSync } from 'node:fs';
import { isEntry } from './is-entry.mjs';

const SHA = /^[0-9a-f]{40}$/;

export function commitRange({ eventName, event }) {
  if (eventName !== 'pull_request') {
    throw new Error(`commit-range: unsupported event "${eventName}"; ci.yml runs on pull_request only`);
  }
  const base = event?.pull_request?.base?.sha;
  const head = event?.pull_request?.head?.sha;
  if (!SHA.test(base ?? '') || !SHA.test(head ?? '')) {
    throw new Error('commit-range: the event has no pull_request base and head SHAs');
  }
  if (base === head) throw new Error('commit-range: base and head are the same commit; nothing to check');
  return { base, head };
}

if (isEntry(import.meta.url)) {
  try {
    const path = process.env.GITHUB_EVENT_PATH;
    if (!path) throw new Error('commit-range: GITHUB_EVENT_PATH is not set');
    const { base, head } = commitRange({
      eventName: process.env.GITHUB_EVENT_NAME,
      event: JSON.parse(readFileSync(path, 'utf8')),
    });
    process.stdout.write(`${base} ${head}\n`);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  }
}
