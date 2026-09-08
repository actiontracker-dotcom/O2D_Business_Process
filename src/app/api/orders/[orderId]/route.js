export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getOrderWithItems } from '@/lib/orders/ordersService';
import { handleApiError, jsonError } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  try {
    const { orderId } = params;
    if (!orderId) {
      return jsonError('Order ID is required.', 400);
    }

    const result = await getOrderWithItems(orderId);
    if (!result) {
      return jsonError('Order not found.', 404);
    }
    return NextResponse.json({ data: result });
  } catch (err) {
    return handleApiError(err);
  }
}