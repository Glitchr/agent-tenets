// True when the module at `moduleUrl` is the script Node was started with. Real paths are compared,
// so symlinks, junctions and Windows short names do not hide a match; any failure means "not the entry".
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function isEntry(moduleUrl) {
  try {
    return realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}
