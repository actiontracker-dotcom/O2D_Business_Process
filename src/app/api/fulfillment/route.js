import { NextResponse } from 'next/server';
import { requireAuth, jsonError } from '@/lib/apiHelpers';
import { hasModuleAccess } from '@/lib/permissions';
import { fulfillmentPreview, mutateFulfillment } from '@/lib/fulfillment/service';
export const dynamic = 'force-dynamic';
export async function GET(request) {
  const session = requireAuth();
  if (!session || !['order', 'accounts', 'invoice', 'payment', 'dispatch', 'delivery', 'partialDeliver', 'receivables'].some(m => hasModuleAccess(session, m))) return jsonError('Module access required.', 403);
  try { return NextResponse.json(await fulfillmentPreview(new URL(request.url).searchParams.get('orderId'))); }
  catch (e) { return jsonError(e.message, e.status || 500); }
}
export async function POST(request) {
  const session = requireAuth();
  if (!session) return jsonError('Authentication required.', 401);
  try { return NextResponse.json(await mutateFulfillment(await request.json(), session)); }
  catch (e) { return jsonError(e.message, e.status || 500); }
}
