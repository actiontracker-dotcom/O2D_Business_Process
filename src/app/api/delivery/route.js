export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getDeliveries, getDeliveriesPage, createDelivery } from '@/lib/delivery/deliveryService';
import { handleApiError, jsonError, requireModuleAccess, parseIntSafe } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('delivery');
  if (!session) return jsonError('Delivery module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const search = searchParams.get('search') || undefined;
    const customer = searchParams.get('customer') || undefined;
    const deliveryStatus = searchParams.get('deliveryStatus') || undefined;
    const dateRange = searchParams.get('dateRange') || undefined;
    const dateFrom = searchParams.get('dateFrom') || undefined;
    const dateTo = searchParams.get('dateTo') || undefined;
    const page = parseIntSafe(searchParams.get('page'), 1);
    const limit = parseIntSafe(searchParams.get('limit'), 20);

    const result = await getDeliveriesPage({
      status, search, customer, deliveryStatus, dateRange, dateFrom, dateTo, page, limit
    });
    return NextResponse.json(result);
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
