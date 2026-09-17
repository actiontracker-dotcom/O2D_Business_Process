export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getPurchaseOrderItems, updatePurchaseOrderItem } from '@/lib/purchaseOrders/purchaseOrdersService';
import { handleApiError, jsonError, requireAuth } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);
  try {
    const { poId } = params;
    if (!poId) {
      return jsonError('Purchase Order ID is required.', 400);
    }

    const items = await getPurchaseOrderItems(poId);
    return NextResponse.json({ data: items, total: items.length });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request) {
  const session = requireAuth(['Admin', 'Order']);
  if (!session) return jsonError('Authentication required.', 401);

  try {
    const body = await request.json();
    const { poItemId, updates } = body;

    if (!poItemId || !updates) {
      return jsonError('poItemId and updates are required.', 400);
    }

    const result = await updatePurchaseOrderItem(poItemId, updates, session.sub || 'Admin');
    
    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
