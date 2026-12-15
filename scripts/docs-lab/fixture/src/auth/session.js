import { ROLE_CAPABILITIES } from './capabilities.js';

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export function readSession(req, store) {
  const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  const session = store.get(token);
  if (!session || session.expiresAt < Date.now()) return null;
  return { user: session.user, capabilities: new Set(ROLE_CAPABILITIES[session.role] ?? []) };
}

export const newSession = (user, role) => ({ user, role, expiresAt: Date.now() + SESSION_TTL_MS });
