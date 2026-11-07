import { NextResponse } from 'next/server';
import { getSessionFromCookies } from '@/lib/auth';

export async function GET() {
  const session = getSessionFromCookies();
  if (!session) return NextResponse.json({ user: null, expiresAt: null });

  const expiresAt = session.exp ? session.exp * 1000 : null;

  return NextResponse.json({
    user: {
      userId: session.userId,
      username: session.username,
      fullName: session.fullName,
      email: session.email,
      role: session.role,
      moduleAccess: session.moduleAccess,
    },
    expiresAt,
  });
}
