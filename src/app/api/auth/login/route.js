import { NextResponse } from 'next/server';
import { authenticateUser, createSessionToken, SESSION_COOKIE_NAME, getSessionCookieOptions } from '@/lib/auth';
import { logActivity } from '@/lib/activityLog';
import { jsonError } from '@/lib/apiHelpers';

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const { email, username, password } = body;

  const identifier = email || username;
  const { user, error } = await authenticateUser(identifier, password);

  if (error) {
    const status = error.includes('inactive') ? 403 : 401;
    return jsonError(error, status);
  }

  const token = createSessionToken(user);
  const res = NextResponse.json({ success: true, user });
  res.cookies.set(SESSION_COOKIE_NAME, token, getSessionCookieOptions());

  logActivity({
    type: 'User Login',
    user: user.email || user.username,
    message: `${user.fullName || user.email || user.username} (${user.role}) logged in`,
  }).catch(() => {});

  return res;
}
