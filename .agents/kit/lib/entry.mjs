// The single fail-open layer for every kit entry script (agent-docs.mjs, guard.mjs).
import { ConfigError, SyncError } from './errors.mjs';

const defaultIo = {
  out: (s) => process.stdout.write(`${s}\n`),
  err: (s) => process.stderr.write(`${s}\n`),
};

/**
 * Run `fn` under the fail-open policy and set `process.exitCode`. `fn` may return an exit code.
 *   cli / hook: ConfigError and SyncError are repo findings: their fix text, exit 1. Any other error:
 *               cli prints the message and exits 1; hook prints one stderr line and exits 0.
 *   guard / silent: every error (those two included) runs `fallback` and exits 0, printing nothing else.
 * Tests inject an error inside `fn` with the testfault.mjs preload; no environment variable can.
 */
export function runEntry(step, fn, { mode, version, fallback, io = defaultIo }) {
  try {
    if (globalThis[Symbol.for('agent-docs.inject-fault')]) throw new Error('injected by testfault.mjs');
    const code = fn();
    process.exitCode = typeof code === 'number' ? code : 0;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (mode === 'guard' || mode === 'silent') {
      try { fallback?.(); } catch { /* fail open even here */ }
      process.exitCode = 0;
    } else if (e instanceof ConfigError || e instanceof SyncError) {
      io.err(`agent-docs: ${message}`);
      process.exitCode = 1;
    } else if (mode === 'hook') {
      io.err(`agent-docs ${version || 'unknown'}: internal error, ${step} skipped: ${message}`);
      process.exitCode = 0;
    } else {
      io.err(`agent-docs: internal error in ${step}: ${message}`);
      process.exitCode = 1;
    }
  }
}
