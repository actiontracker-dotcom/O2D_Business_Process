export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { updateOrderItem, deleteOrderItem } from '@/lib/orders/ordersService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function PATCH(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);
  try {
    const { orderId, itemId } = params;
    if (!orderId || !itemId) return jsonError('Order ID and Item ID are required.', 400);

    const body = await request.json();
    const { partNo, requiredQty } = body;

    const updates = {};
    if (partNo !== undefined) updates.partNo = partNo;
    if (requiredQty !== undefined) updates.requiredQty = Number(requiredQty);

    const result = await updateOrderItem(orderId, itemId, updates, session.username || 'Admin');
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);
  try {
    const { orderId, itemId } = params;
    if (!orderId || !itemId) return jsonError('Order ID and Item ID are required.', 400);

    const result = await deleteOrderItem(orderId, itemId, session.username || 'Admin');
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
