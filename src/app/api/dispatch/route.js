export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getDispatches, createDispatch, checkDispatchEligibility } from '@/lib/dispatch/dispatchService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('dispatch');
  if (!session) return jsonError('Dispatch module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const orderId = searchParams.get('orderId') || undefined;
    const invoiceId = searchParams.get('invoiceId') || undefined;

    const data = await getDispatches({ status, orderId, invoiceId });
    return NextResponse.json({ data, total: data.length });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireModuleAccess('dispatch');
  if (!session) return jsonError('Dispatch module access required.', 403);

  try {
    const body = await request.json();
    const { orderId, invoiceId, dispatchQty, dispatchDate, dispatchNumber, transporter, vehicleNumber, lrNumber, dispatchAddress, preparedBy, remark } = body;

    if (!orderId) {
      return jsonError('orderId is required.', 400);
    }

    if (!dispatchQty || dispatchQty <= 0) {
      return jsonError('dispatchQty must be greater than zero.', 400);
    }

    const result = await createDispatch({
      orderId,
      invoiceId,
      dispatchQty,
      dispatchDate,
      dispatchNumber,
      transporter,
      vehicleNumber,
      lrNumber,
      dispatchAddress,
      preparedBy,
      remark,
    }, session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.errors.join('; '), 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
