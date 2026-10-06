export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getDeliveries, createDelivery } from '@/lib/delivery/deliveryService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('delivery');
  if (!session) return jsonError('Delivery module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const orderId = searchParams.get('orderId') || undefined;
    const dispatchId = searchParams.get('dispatchId') || undefined;

    const data = await getDeliveries({ status, orderId, dispatchId });
    return NextResponse.json({ data, total: data.length });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireModuleAccess('delivery');
  if (!session) return jsonError('Delivery module access required.', 403);

  try {
    const body = await request.json();
    const { dispatchId, deliveryDate, receivedBy, receiverContact, podNumber, podFile, deliveryRemark } = body;

    if (!dispatchId) {
      return jsonError('dispatchId is required.', 400);
    }

    const result = await createDelivery({
      dispatchId,
      deliveryDate,
      receivedBy,
      receiverContact,
      podNumber,
      podFile,
      deliveryRemark,
    }, session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.errors.join('; '), 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
