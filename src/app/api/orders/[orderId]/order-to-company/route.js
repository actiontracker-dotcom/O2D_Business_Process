export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { submitOrderItemsToCompany } from '@/lib/orders/ordersService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function POST(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);

  try {
    const { orderId } = params;
    if (!orderId) {
      return jsonError('Order ID is required.', 400);
    }

    const body = await request.json().catch(() => ({}));
    const { itemIds } = body;

    if (!Array.isArray(itemIds) || itemIds.length === 0) {
      return jsonError('At least one item ID must be selected.', 400);
    }

    const result = await submitOrderItemsToCompany({
      orderId,
      itemIds,
      user: session.name || session.sub || 'Admin',
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
