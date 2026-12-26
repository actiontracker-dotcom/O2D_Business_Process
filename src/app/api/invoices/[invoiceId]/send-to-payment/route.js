export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { sendInvoiceToPayment, validateInvoiceForSendToPayment } from '@/lib/invoices/invoicesService';
import { createPayment } from '@/lib/payments/paymentsService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

/**
 * POST /api/invoices/[invoiceId]/send-to-payment
 *
 * Invoice employee (or Admin) submits payment details entered on the Invoice form
 * and hands the invoice to Accounts.
 *
 * Body (optional): { payment: { paymentAmount, paymentDate, paymentMode, transactionReference, bank, remark } }
 *
 * Steps:
 * 1. Validate invoice exists, is not Cancelled, and parent Order can move to Payment
 * 2. Persist payment (existing createPayment service) when amount provided
 * 3. Advance Order lifecycle Invoice → Payment (and mark Draft invoice Sent)
 * Does NOT verify payment or move to Dispatch.
 */
export async function POST(request, { params }) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);

  try {
    const { invoiceId } = params;
    if (!invoiceId) {
      return jsonError('Invoice ID is required.', 400);
    }

    const preflight = await validateInvoiceForSendToPayment(invoiceId);
    if (!preflight.success) {
      return jsonError(preflight.error, 400);
    }

    let payment = null;
    try {
      const body = await request.json();
      payment = body?.payment || null;
    } catch {
      payment = null;
    }

    const user = session.sub || session.username || 'Admin';

    let paymentResult = null;
    if (payment && Number(payment.paymentAmount) > 0) {
      paymentResult = await createPayment(invoiceId, payment, user);
      if (!paymentResult.success) {
        return jsonError(paymentResult.error, 400);
      }
    }

    const result = await sendInvoiceToPayment(invoiceId, user);
    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({
      success: true,
      ...result,
      paymentId: paymentResult?.paymentId || null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
