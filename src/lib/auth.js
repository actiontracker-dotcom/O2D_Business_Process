import jwt from 'jsonwebtoken';
import { cookies } from 'next/headers';
import { findUserByEmailOrUsername, verifyPassword } from '@/lib/users/usersService';

const SECRET = process.env.AUTH_SECRET || 'dev-secret-change-me';
const COOKIE_NAME = 'inventory_session';
const SESSION_TTL = '24h';
const SESSION_MAX_AGE = 60 * 60 * 24; // 24 hours in seconds

/**
 * Authenticate a user against the Users sheet in Google Sheets using Email ID or Username.
 *
 * Returns { user, error } where:
 *   - user is the safe user object on success (no password fields)
 *   - error is a string message on failure
 */
export async function authenticateUser(emailOrUsername, password) {
  if (!emailOrUsername || !password) {
    return { user: null, error: 'Email ID and password are required.' };
  }

  const cleanIdentifier = String(emailOrUsername).trim().toLowerCase();
  const user = await findUserByEmailOrUsername(cleanIdentifier);
  if (!user) {
    return { user: null, error: 'Invalid email ID or password.' };
  }

  if (String(user.status || '').trim().toLowerCase() !== 'active') {
    return { user: null, error: 'Your account is inactive. Please contact an administrator.' };
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    return { user: null, error: 'Invalid email ID or password.' };
  }

  return {
    user: {
      userId: user.userId,
      username: user.username,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      department: user.department,
      moduleAccess: user.moduleAccess,
    },
    error: null,
  };
}

/**
 * @deprecated Use authenticateUser() instead. Kept for backward compatibility.
 */
export function verifyCredentials(emailOrUsername, password) {
  return authenticateUser(emailOrUsername, password);
}

export function createSessionToken(user) {
  return jwt.sign(
    {
      sub: user.userId,
      userId: user.userId,
      username: user.username,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      moduleAccess: user.moduleAccess,
    },
    SECRET,
    { expiresIn: SESSION_TTL }
  );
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
    maxAge: SESSION_MAX_AGE,
  };
}
