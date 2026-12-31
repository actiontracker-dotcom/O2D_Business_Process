export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getOTDDashboard } from '@/lib/otdDashboard/otdDashboardService';
import { handleApiError, jsonError, requireModuleAccess, parseIntSafe } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('otd');
  if (!session) return jsonError('OTD module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const filters = {};

    if (searchParams.get('search')) filters.search = searchParams.get('search');
    if (searchParams.get('customer')) filters.customer = searchParams.get('customer');
    if (searchParams.get('salesPerson')) filters.salesPerson = searchParams.get('salesPerson');
    if (searchParams.get('division')) filters.division = searchParams.get('division');
    if (searchParams.get('orderStatus')) filters.orderStatus = searchParams.get('orderStatus');
    if (searchParams.get('priority')) filters.priority = searchParams.get('priority');
    if (searchParams.get('dateFrom')) filters.dateFrom = searchParams.get('dateFrom');
    if (searchParams.get('dateTo')) filters.dateTo = searchParams.get('dateTo');
    if (searchParams.get('dateRange')) filters.dateRange = searchParams.get('dateRange');
    if (searchParams.get('cardType')) filters.cardType = searchParams.get('cardType');

    filters.page = parseIntSafe(searchParams.get('page'), 1);
    filters.limit = parseIntSafe(searchParams.get('limit'), 20);

    const data = await getOTDDashboard(filters);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
