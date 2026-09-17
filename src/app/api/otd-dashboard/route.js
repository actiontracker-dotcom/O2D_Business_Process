export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getOTDDashboard } from '@/lib/otdDashboard/otdDashboardService';
import { handleApiError, requireAuth, jsonError } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);
  try {
    const { searchParams } = new URL(request.url);
    const filters = {};

    if (searchParams.get('customer')) filters.customer = searchParams.get('customer');
    if (searchParams.get('division')) filters.division = searchParams.get('division');
    if (searchParams.get('salesPerson')) filters.salesPerson = searchParams.get('salesPerson');
    if (searchParams.get('orderStatus')) filters.orderStatus = searchParams.get('orderStatus');
    if (searchParams.get('currentStage')) filters.currentStage = searchParams.get('currentStage');
    if (searchParams.get('priority')) filters.priority = searchParams.get('priority');
    if (searchParams.get('dateFrom')) filters.dateFrom = searchParams.get('dateFrom');
    if (searchParams.get('dateTo')) filters.dateTo = searchParams.get('dateTo');

    const data = await getOTDDashboard(filters);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
