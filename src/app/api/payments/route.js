export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getPayments, createPayment, getInvoicePaymentSummary } from '@/lib/payments/paymentsService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('payment');
  if (!session) return jsonError('Payment module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const invoiceId = searchParams.get('invoiceId') || undefined;
    const status = searchParams.get('status') || undefined;

    if (invoiceId) {
      const summary = await getInvoicePaymentSummary(invoiceId);
      return NextResponse.json({ data: summary });
    }

    const data = await getPayments({ status });
    return NextResponse.json({ data, total: data.length });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireModuleAccess('payment');
  if (!session) return jsonError('Payment module access required.', 403);

  try {
    const body = await request.json();
    const { invoiceId, paymentAmount, paymentDate, paymentMode, transactionReference, bank, remark } = body;

    if (!invoiceId) {
      return jsonError('invoiceId is required.', 400);
    }

    if (!paymentAmount || paymentAmount <= 0) {
      return jsonError('paymentAmount must be greater than zero.', 400);
    }

    const result = await createPayment(invoiceId, {
      paymentAmount,
      paymentDate,
      paymentMode,
      transactionReference,
      bank,
      remark,
    }, session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
