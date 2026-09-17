export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { findByPartNo } from '@/lib/inventory/inventoryService';
import { serializeRecord } from '@/lib/inventory/serializeRecord';
import { handleApiError, jsonError, requireAuth } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);
  try {
    const partNo = decodeURIComponent(params.partNo);
    const record = await findByPartNo(partNo);
    if (!record) return jsonError(`Part No. "${partNo}" was not found.`, 404);
    return NextResponse.json({ data: serializeRecord(record) });
  } catch (err) {
    return handleApiError(err);
  }
}
