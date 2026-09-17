export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getOemOrder, updateOemOrder } from '@/lib/oemOrders/oemOrdersService';
import { handleApiError, jsonError, requireAuth } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);
  try {
    const { oemOrderId } = params;
    if (!oemOrderId) {
      return jsonError('OEM Order ID is required.', 400);
    }

    const oemOrder = await getOemOrder(oemOrderId);
    if (!oemOrder) {
      return jsonError('OEM Order not found.', 404);
    }

    return NextResponse.json({ data: oemOrder });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  const session = requireAuth(['Admin', 'Order']);
  if (!session) return jsonError('Authentication required.', 401);

  try {
    const { oemOrderId } = params;
    if (!oemOrderId) {
      return jsonError('OEM Order ID is required.', 400);
    }

    const body = await request.json();
    const { updates } = body;

    if (!updates || typeof updates !== 'object') {
      return jsonError('Request must include an "updates" object.', 400);
    }

    const result = await updateOemOrder(oemOrderId, updates, session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
