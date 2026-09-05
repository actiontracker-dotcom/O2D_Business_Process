import { NextResponse } from 'next/server';
import { getSessionFromCookies } from '@/lib/auth';

export async function GET() {
  const session = getSessionFromCookies();
  if (!session) return NextResponse.json({ user: null });
  return NextResponse.json({ user: { username: session.sub, role: session.role } });
}
