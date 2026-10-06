export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { invalidateCache, loadInventory } from '@/lib/inventory/inventoryService';
import { handleApiError, requireModuleAccess, jsonError } from '@/lib/apiHelpers';

/**
 * POST /api/inventory/refresh
 *
 * Forces a fresh read from the Logistics-maintained Inventory sheet,
 * bypassing the in-memory cache. Call this after Logistics manually
 * updates stock in the Google Spreadsheet to immediately reflect
 * the latest data in the OTD application.
 *
 * The Inventory sheet IS the Logistics stock source — there is no
 * separate logistics table. This endpoint simply invalidates the
 * cache so the next read fetches the latest sheet data.
 */
export async function POST() {
  const session = requireModuleAccess('inventory');
  if (!session) return jsonError('Inventory module access required.', 403);
  try {
    invalidateCache();
    const { records } = await loadInventory({ forceRefresh: true });

    return NextResponse.json({
      success: true,
      message: 'Inventory cache refreshed from Logistics stock source.',
      totalParts: records.length,
      refreshedAt: new Date().toISOString(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
