export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { queryInventory } from '@/lib/inventory/inventoryService';
import { serializeRecords } from '@/lib/inventory/serializeRecord';
import { handleApiError, parseIntSafe, requireAuth, jsonError } from '@/lib/apiHelpers';
import { STOCK_STATUS } from '@/constants/inventory';

export async function GET(request) {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);
  try {
    const { searchParams } = new URL(request.url);
    const page = parseIntSafe(searchParams.get('page'), 1);
    const pageSize = Math.min(parseIntSafe(searchParams.get('pageSize'), 25), 200);
    const search = searchParams.get('search') || '';
    const { records, pagination } = await queryInventory({
      search,
      filters: { stockStatus: [STOCK_STATUS.OUT_OF_STOCK] },
      sortBy: 'partNo',
      sortDir: 'asc',
      page,
      pageSize,
    });
    return NextResponse.json({ data: serializeRecords(records), pagination });
  } catch (err) {
    return handleApiError(err);
  }
}
