// Test-only preload (never shipped: lib/manifest.mjs excludes it). Makes runEntry throw inside fn.
globalThis[Symbol.for('agent-docs.inject-fault')] = true;
