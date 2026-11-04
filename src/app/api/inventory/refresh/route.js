export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { invalidateCache, loadInventory } from '@/lib/inventory/inventoryService';
import { recheckMaterialRequiredOrders } from '@/lib/orders/ordersService';
import { handleApiError, requireModuleAccess, jsonError } from '@/lib/apiHelpers';

/**
 * POST /api/inventory/refresh
 *
 * Forces a fresh read from the Logistics-maintained Inventory sheet,
 * bypassing the in-memory cache. Call this after Logistics manually
 * updates stock in the Google Spreadsheet to immediately reflect
 * the latest data in the OTD application.
 *
 * Automatically triggers a stock re-check for any active Material Required orders
 * so orders transition to Processing automatically as soon as stock is refreshed.
 */
export async function POST() {
  const session = requireModuleAccess('inventory');
  if (!session) return jsonError('Inventory module access required.', 403);
  try {
    invalidateCache();
    const { records } = await loadInventory({ forceRefresh: true });

    let autoRecheck = null;
    try {
      autoRecheck = await recheckMaterialRequiredOrders(session.sub || 'System');
    } catch (err) {
      console.warn('[inventory/refresh] Auto stock recheck failed:', err.message);
    }

    return NextResponse.json({
      success: true,
      message: 'Inventory cache refreshed from Logistics stock source.',
      totalParts: records.length,
      refreshedAt: new Date().toISOString(),
      autoRecheck,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
