export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getMaterialRequests, getMaterialRequestsPage, createMaterialRequest } from '@/lib/materialRequests/materialRequestsService';
import { handleApiError, jsonError, requireModuleAccess, parseIntSafe } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const search = searchParams.get('search') || undefined;
    const customer = searchParams.get('customer') || undefined;
    const department = searchParams.get('department') || undefined;
    const dateRange = searchParams.get('dateRange') || undefined;
    const dateFrom = searchParams.get('dateFrom') || undefined;
    const dateTo = searchParams.get('dateTo') || undefined;
    const page = parseIntSafe(searchParams.get('page'), 1);
    const limit = parseIntSafe(searchParams.get('limit'), 20);

    const result = await getMaterialRequestsPage({
      status, search, customer, department, dateRange, dateFrom, dateTo, page, limit
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);

  try {
    const body = await request.json();
    const { orderId } = body;

    if (!orderId || typeof orderId !== 'string' || !orderId.trim()) {
      return jsonError('orderId is required.', 400);
    }

    const result = await createMaterialRequest(orderId.trim(), session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.error, 400, { existingMRId: result.existingMRId });
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
