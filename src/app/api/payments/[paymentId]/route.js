export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getPayment, updatePayment } from '@/lib/payments/paymentsService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireModuleAccess('payment');
  if (!session) return jsonError('Payment module access required.', 403);
  try {
    const { paymentId } = params;
    if (!paymentId) {
      return jsonError('Payment ID is required.', 400);
    }

    const payment = await getPayment(paymentId);
    if (!payment) {
      return jsonError('Payment not found.', 404);
    }

    return NextResponse.json({ data: payment });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  const session = requireModuleAccess('payment');
  if (!session) return jsonError('Payment module access required.', 403);

  try {
    const { paymentId } = params;
    if (!paymentId) {
      return jsonError('Payment ID is required.', 400);
    }

    const body = await request.json();
    const { updates } = body;

    if (!updates || typeof updates !== 'object') {
      return jsonError('Request must include an "updates" object.', 400);
    }

    const result = await updatePayment(paymentId, updates, session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
