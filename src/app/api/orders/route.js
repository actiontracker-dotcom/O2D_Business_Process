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
    const search = searchParams.get('search') || undefined;
    const customer = searchParams.get('customer') || undefined;
    const salesPerson = searchParams.get('salesPerson') || undefined;
    const division = searchParams.get('division') || undefined;
    const orderStatus = searchParams.get('orderStatus') || undefined;
    const statusCard = searchParams.get('statusCard') || undefined;
    const timeliness = searchParams.get('timeliness') || undefined;
    const paymentStatus = searchParams.get('paymentStatus') || undefined;
    const priority = searchParams.get('priority') || undefined;
    const dateRange = searchParams.get('dateRange') || undefined;
    const dateFrom = searchParams.get('dateFrom') || undefined;
    const dateTo = searchParams.get('dateTo') || undefined;
    const page = parseIntSafe(searchParams.get('page'), 1);
    const limit = parseIntSafe(searchParams.get('limit'), 20);
    const result = await getOrdersPage({ status, search, customer, salesPerson, division, orderStatus, statusCard, timeliness, paymentStatus, priority, dateRange, dateFrom, dateTo, page, limit });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}