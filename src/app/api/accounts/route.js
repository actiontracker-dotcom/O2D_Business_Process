import { NextResponse } from 'next/server';
import { requireAuth, jsonError } from '@/lib/apiHelpers';
import { accountsView, transact } from '@/lib/accounts/service';
import { RuleError } from '@/lib/accounts/rules.mjs';
export const dynamic = 'force-dynamic';
async function respond(fn) {
  const user = requireAuth();
  if (!user) return jsonError('Authentication required', 401);
  try {
    return NextResponse.json(await fn(user));
  } catch (e) {
    if (e instanceof RuleError)
      return jsonError(e.message, e.message === 'Access denied' ? 403 : 400);
    return jsonError(
      'Sheets request failed or changed concurrently. Refresh before retrying.',
      503,
    );
  }
}
export function GET(req) {
  return respond((user) =>
    accountsView(user, req.nextUrl.searchParams.get('id')),
  );
}
export function POST(req) {
  return respond(async (user) => transact(await req.json(), user));
}
