export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getOrdersPage } from '@/lib/orders/ordersService';
import { handleApiError, jsonError, requireAuth, requireModuleAccess, parseIntSafe } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const page = parseIntSafe(searchParams.get('page'), 1);
    const limit = parseIntSafe(searchParams.get('limit'), 20);
    const result = await getOrdersPage({ status, page, limit });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}