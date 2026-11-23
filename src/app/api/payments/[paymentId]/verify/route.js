export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { verifyPayment } from '@/lib/payments/paymentsService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

/**
 * POST /api/payments/[paymentId]/verify
 *
 * Accounts (or Admin) verifies the customer payment.
 * Advances the common Order lifecycle: Payment → Dispatch.
 */
export async function POST(request, { params }) {
  const session = requireModuleAccess('payment');
  if (!session) return jsonError('Payment module access required.', 403);

  try {
    const { paymentId } = params;
    if (!paymentId) {
      return jsonError('Payment ID is required.', 400);
    }

    let remark;
    try {
      const body = await request.json();
      remark = body?.remark;
    } catch { /* empty body ok */ }

    const user = session.fullName || session.username || session.sub || 'Admin';
    const result = await verifyPayment(paymentId, user, { remark });
    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
