export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getProcurementByPart, getProcurementForPart } from '@/lib/inventory/procurementService';
import { handleApiError, requireAuth, jsonError } from '@/lib/apiHelpers';

/**
 * GET /api/inventory/procurement
 *
 * Returns procurement tracking data aggregated by Part Number.
 * Shows ordered/received/pending quantities across all active POs.
 * This is READ-ONLY — does not modify inventory or stock.
 *
 * Query params:
 *   partNo (optional) — filter to a specific part number
 */
export async function GET(request) {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);
  try {
    const { searchParams } = new URL(request.url);
    const partNo = searchParams.get('partNo');

    if (partNo) {
      const result = await getProcurementForPart(partNo);
      if (!result) {
        return NextResponse.json({ data: null, message: 'No active procurement found for this part.' });
      }
      return NextResponse.json({ data: result });
    }

    const data = await getProcurementByPart();
    return NextResponse.json({ data, total: data.length });
  } catch (err) {
    return handleApiError(err);
  }
}
