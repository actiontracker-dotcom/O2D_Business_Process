export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getOrderWithItems, updateOrder, getOrderItems } from '@/lib/orders/ordersService';
import { recalculateAllStockReservations } from '@/lib/orders/reservationService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);
  try {
    const { orderId } = params;
    if (!orderId) {
      return jsonError('Order ID is required.', 400);
    }

    // Pure read path: serve from the shared read cache. Every write path
    // invalidates the affected sheet immediately, so this stays correct while
    // avoiding a full Google Sheets re-read on every detail open.
    const result = await getOrderWithItems(orderId, { fresh: false });
    if (!result) {
      return jsonError('Order not found.', 404);
    }
    return NextResponse.json({ data: result });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  try {
    const session = requireModuleAccess('order');
    if (!session) return jsonError('Order module access required.', 403);

    const { orderId } = params;
    if (!orderId) {
      return jsonError('Order ID is required.', 400);
    }

    const body = await request.json();
    const { updates } = body;
    if (!updates || typeof updates !== 'object') {
      return jsonError('updates object is required.', 400);
    }

    const result = await updateOrder(orderId, updates, session.sub);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request, { params }) {
  try {
    const session = requireModuleAccess('order');
    if (!session) return jsonError('Order module access required.', 403);

    const { orderId } = params;
    if (!orderId) {
      return jsonError('Order ID is required.', 400);
    }

    // Soft-delete: set Order Status = Cancelled (row stays in sheet so sync won't recreate it)
    const result = await updateOrder(orderId, {
      'Order Status': 'Cancelled',
    }, session.sub);

    let autoRecheck = null;
    try {
      autoRecheck = await recalculateAllStockReservations({ forceFresh: true, user: session.sub || 'Order Cancelled' });
    } catch (err) {
      console.warn(`[orders/delete] Auto stock recalculation failed for ${orderId}:`, err.message);
    }

    return NextResponse.json({ success: true, message: 'Order cancelled', ...result, autoRecheck });
  } catch (err) {
    return handleApiError(err);
  }
}