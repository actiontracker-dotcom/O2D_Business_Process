export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getDelivery, updateDelivery, getDeliveryDocuments } from '@/lib/delivery/deliveryService';
import { handleApiError, jsonError, requireAdmin } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  try {
    const { deliveryId } = params;
    if (!deliveryId) {
      return jsonError('Delivery ID is required.', 400);
    }

    const delivery = await getDelivery(deliveryId);
    if (!delivery) {
      return jsonError('Delivery not found.', 404);
    }

    const documents = await getDeliveryDocuments(deliveryId);

    return NextResponse.json({ data: { ...delivery, documents } });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  const session = requireAdmin();
  if (!session) return jsonError('Admin authentication required.', 401);

  try {
    const { deliveryId } = params;
    if (!deliveryId) {
      return jsonError('Delivery ID is required.', 400);
    }

    const body = await request.json();
    const { updates } = body;

    if (!updates || typeof updates !== 'object') {
      return jsonError('Request must include an "updates" object.', 400);
    }

    const result = await updateDelivery(deliveryId, updates, session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
