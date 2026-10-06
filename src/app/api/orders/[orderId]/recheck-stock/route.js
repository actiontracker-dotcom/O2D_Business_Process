export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { recheckOrderStock } from '@/lib/orders/ordersService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

/**
 * POST /api/orders/[orderId]/recheck-stock
 *
 * Forces a fresh inventory read (bypasses cache) and recalculates
 * stock for all items in the order. Use this after Logistics
 * manually updates the Inventory sheet to reflect the latest stock.
 *
 * The Inventory sheet IS the Logistics stock source — OTD never
 * writes to it. This endpoint only reads the latest data.
 */
export async function POST(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);

  try {
    const { orderId } = params;
    if (!orderId) {
      return jsonError('Order ID is required.', 400);
    }

    const result = await recheckOrderStock(orderId, session.sub || 'Admin');
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
