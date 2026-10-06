import jwt from 'jsonwebtoken';
import { cookies } from 'next/headers';
import { findUserByUsername, verifyPassword } from '@/lib/users/usersService';

const SECRET = process.env.AUTH_SECRET || 'dev-secret-change-me';
const COOKIE_NAME = 'inventory_session';
const SESSION_TTL = '8h';

/**
 * Authenticate a user against the Users sheet in Google Sheets.
 *
 * Returns { user, error } where:
 *   - user is the safe user object on success (no password fields)
 *   - error is a string message on failure
 *
 * Password comparison is done via verifyPassword() which is structured so
 * that switching to bcrypt later requires only changing that one function.
 */
export async function authenticateUser(username, password) {
  if (!username || !password) {
    return { user: null, error: 'Username and password are required.' };
  }

  const user = await findUserByUsername(username);
  if (!user) {
    return { user: null, error: 'Invalid username or password.' };
  }

  if (user.status !== 'Active') {
    return { user: null, error: 'Your account is inactive. Please contact an administrator.' };
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    return { user: null, error: 'Invalid username or password.' };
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
 * @deprecated Use authenticateUser() instead. Kept for backward compatibility
 * during migration. Will be removed once all callers are updated.
 */
export function verifyCredentials(username, password) {
  return authenticateUser(username, password);
}

export function createSessionToken(user) {
  return jwt.sign(
    {
      sub: user.userId,
      userId: user.userId,
      username: user.username,
      fullName: user.fullName,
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
    maxAge: 60 * 60 * 8,
  };
}