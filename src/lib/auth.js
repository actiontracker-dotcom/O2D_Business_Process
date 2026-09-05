import jwt from 'jsonwebtoken';
import { cookies } from 'next/headers';

const SECRET = process.env.AUTH_SECRET || 'dev-secret-change-me';
const COOKIE_NAME = 'inventory_session';
const SESSION_TTL = '8h';

/**
 * Minimal admin authentication. There is a single admin account configured
 * via ADMIN_USERNAME / ADMIN_PASSWORD env vars. Everyone else is treated as
 * a read-only "viewer" (no login required to browse, per section 30: normal
 * users get read-only access; only the admin can mutate data / import / export
 * sensitive reports / view activity logs).
 */
export function verifyCredentials(username, password) {
  const expectedUser = process.env.ADMIN_USERNAME || 'admin';
  const expectedPass = process.env.ADMIN_PASSWORD || 'admin123';
  return username === expectedUser && password === expectedPass;
}

export function createSessionToken(username) {
  return jwt.sign({ sub: username, role: 'admin' }, SECRET, { expiresIn: SESSION_TTL });
}

export function verifySessionToken(token) {
  try {
    return jwt.verify(token, SECRET);
  } catch {
    return null;
  }
}

export function getSessionFromCookies() {
  const store = cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

export const SESSION_COOKIE_NAME = COOKIE_NAME;

export function getSessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 8,
  };
}
