export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getOrderItems, addOrderItem } from '@/lib/orders/ordersService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);
  try {
    const { orderId } = params;
    if (!orderId) return jsonError('Order ID is required.', 400);
    const items = await getOrderItems(orderId);
    return NextResponse.json({ data: items });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);
  try {
    const { orderId } = params;
    if (!orderId) return jsonError('Order ID is required.', 400);

    const body = await request.json();
    const { partNo, requiredQty } = body;

    if (!partNo || !requiredQty || Number(requiredQty) <= 0) {
      return jsonError('partNo and a positive requiredQty are required.', 400);
    }

    const result = await addOrderItem(orderId, partNo, Number(requiredQty), session.username || 'Admin');
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
