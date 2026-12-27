import { NextResponse } from 'next/server';
import { requireAuth, jsonError } from '@/lib/apiHelpers';
import { getCustomerCreditPolicies, saveCustomerCreditPolicy } from '@/lib/accounts/service';
import { RuleError } from '@/lib/accounts/rules.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const user = requireAuth();
  if (!user) return jsonError('Authentication required', 401);
  try {
    const data = await getCustomerCreditPolicies(user);
    return NextResponse.json(data);
  } catch (e) {
    if (e instanceof RuleError)
      return jsonError(e.message, e.message === 'Access denied' ? 403 : 400);
    return jsonError('Failed to fetch credit policies: ' + e.message, 500);
  }
}

export async function POST(req) {
  const user = requireAuth();
  if (!user) return jsonError('Authentication required', 401);
  try {
    const body = await req.json();
    const result = await saveCustomerCreditPolicy(body, user);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof RuleError)
      return jsonError(e.message, e.message === 'Access denied' ? 403 : 400);
    return jsonError(e.message || 'Failed to save credit policy', 400);
  }
}
