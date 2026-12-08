// Error classes shared by the kit. Both are repo findings: entry scripts exit 1 with the message
// even under --hook. Any other exception takes the fail-open path.

/** A bad `.agents/kit/config.json`. The message names the key and how to fix it. */
export class ConfigError extends Error {
  constructor(message) { super(message); this.name = 'ConfigError'; }
}

/** A repo state `sync` cannot resolve on its own. The message is the fix text. */
export class SyncError extends Error {
  constructor(message) { super(message); this.name = 'SyncError'; }
}
