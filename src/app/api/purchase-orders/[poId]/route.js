export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getPurchaseOrder, getPurchaseOrderItems, updatePurchaseOrder } from '@/lib/purchaseOrders/purchaseOrdersService';
import { handleApiError, jsonError, requireAuth } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);
  try {
    const { poId } = params;
    if (!poId) {
      return jsonError('Purchase Order ID is required.', 400);
    }

    const po = await getPurchaseOrder(poId);
    if (!po) {
      return jsonError('Purchase Order not found.', 404);
    }

    const items = await getPurchaseOrderItems(poId);

    return NextResponse.json({ data: { ...po, items } });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  const session = requireAuth(['Admin', 'Order']);
  if (!session) return jsonError('Authentication required.', 401);

  try {
    const { poId } = params;
    if (!poId) {
      return jsonError('Purchase Order ID is required.', 400);
    }

    const body = await request.json();
    const { updates } = body;

    if (!updates || typeof updates !== 'object') {
      return jsonError('Request must include an "updates" object.', 400);
    }

    const result = await updatePurchaseOrder(poId, updates, session.sub || 'Admin');
    
    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
