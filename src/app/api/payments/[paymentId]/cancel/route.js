export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { cancelPayment } from '@/lib/payments/paymentsService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

/**
 * POST /api/payments/[paymentId]/cancel
 *
 * Accounts (or Admin) cancels a payment record.
 * Preserves the original record in the sheet, sets Payment Status = Cancelled,
 * saves the cancellation reason, and recalculates the invoice's Rest Amount.
 */
export async function POST(request, { params }) {
  const session = requireModuleAccess('payment');
  if (!session) return jsonError('Payment module access required.', 403);

  try {
    const { paymentId } = params;
    if (!paymentId) {
      return jsonError('Payment ID is required.', 400);
    }

    const body = await request.json();
    const { reason } = body || {};

    if (!reason || !String(reason).trim()) {
      return jsonError('Cancellation reason is required before confirming.', 400);
    }

    const user = session.fullName || session.username || session.sub || 'Admin';
    const result = await cancelPayment(paymentId, user, { reason: String(reason).trim() });
    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
