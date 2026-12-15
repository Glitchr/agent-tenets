import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * True when the module at `moduleUrl` (pass `import.meta.url`) is the script node was started with.
 * Compares real paths: a run through a junction or symlinked directory is still a direct run.
 */
export function isEntry(moduleUrl) {
  return Boolean(process.argv[1]) && realpathSync(fileURLToPath(moduleUrl)) === realpathSync(process.argv[1]);
}
