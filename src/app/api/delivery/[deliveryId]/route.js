export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getDelivery, updateDelivery, getDeliveryDocuments } from '@/lib/delivery/deliveryService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireModuleAccess('delivery');
  if (!session) return jsonError('Delivery module access required.', 403);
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
  const session = requireModuleAccess('delivery');
  if (!session) return jsonError('Delivery module access required.', 403);

  try {
    const { deliveryId } = params;
    if (!deliveryId) {
      return jsonError('Delivery ID is required.', 400);
    }

    const body = await request.json();
    const { updates } = body;
    if (/^FV-/.test(deliveryId)) {
      const { readTransaction, mutateFulfillment } = await import('@/lib/fulfillment/service');
      const tx = await readTransaction(['Delivery']);
      const delivery = tx.db.Delivery.find(row => row['Delivery ID'] === deliveryId);
      if (!delivery) return jsonError('Delivery not found', 404);
      return NextResponse.json(await mutateFulfillment({ action: 'verifyReceipt', orderId: delivery['Order ID'], deliveryId, operationId: body.operationId || crypto.randomUUID() }, session));
    }

    if (!updates || typeof updates !== 'object') {
      return jsonError('Request must include an "updates" object.', 400);
    }

    const result = await updateDelivery(deliveryId, updates, session.sub || 'Admin');

    if (!result.success) {
      // e.g. Delivery written but Order lifecycle failed — surface partial failure
      return jsonError(result.error, 400, {
        deliveryId: result.deliveryId,
        deliveryStatus: result.deliveryStatus,
        orderLifecycleFailed: !!result.orderLifecycleFailed,
      });
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
