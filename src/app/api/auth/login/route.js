import { NextResponse } from 'next/server';
import { verifyCredentials, createSessionToken, SESSION_COOKIE_NAME, getSessionCookieOptions } from '@/lib/auth';
import { logActivity } from '@/lib/activityLog';
import { jsonError } from '@/lib/apiHelpers';

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const { username, password } = body;

  if (!username || !password) {
    return jsonError('Username and password are required.', 400);
  }

  if (!verifyCredentials(username, password)) {
    return jsonError('Invalid username or password.', 401);
  }

  const token = createSessionToken(username);
  const res = NextResponse.json({ success: true, user: { username, role: 'admin' } });
  res.cookies.set(SESSION_COOKIE_NAME, token, getSessionCookieOptions());

  logActivity({ type: 'User Login', user: username, message: `${username} logged in` }).catch(() => {});

  return res;
}
