export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getPayments, getPaymentsPage, getPendingPaymentsPage, getPaidInvoicesPage, createPayment, updatePayment, getInvoicePaymentSummary } from '@/lib/payments/paymentsService';
import { handleApiError, jsonError, requireModuleAccess, parseIntSafe } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('payment');
  if (!session) return jsonError('Payment module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const invoiceId = searchParams.get('invoiceId') || undefined;
    const status = searchParams.get('status') || undefined;
    const search = searchParams.get('search') || undefined;
    const customer = searchParams.get('customer') || undefined;
    const paymentStatus = searchParams.get('paymentStatus') || undefined;
    const paymentMode = searchParams.get('paymentMode') || undefined;
    const orderStatus = searchParams.get('orderStatus') || undefined;
    const deliveryStatus = searchParams.get('deliveryStatus') || undefined;
    const dateRange = searchParams.get('dateRange') || undefined;
    const dateFrom = searchParams.get('dateFrom') || undefined;
    const dateTo = searchParams.get('dateTo') || undefined;
    const page = parseIntSafe(searchParams.get('page'), 1);
    const limit = parseIntSafe(searchParams.get('limit'), 20);

    if (invoiceId) {
      const summary = await getInvoicePaymentSummary(invoiceId);
      return NextResponse.json({ data: summary });
    }

    if (status === 'pending') {
      const result = await getPendingPaymentsPage({
        search, customer, paymentStatus, orderStatus, deliveryStatus, dateRange, dateFrom, dateTo, page, limit
      });
      return NextResponse.json(result);
    }

    if (status === 'paid' || status === 'paid-invoices') {
      const result = await getPaidInvoicesPage({
        search, customer, orderStatus, deliveryStatus, dateRange, dateFrom, dateTo, page, limit
      });
      return NextResponse.json(result);
    }

    const result = await getPaymentsPage({
      status, search, customer, paymentStatus, paymentMode, dateRange, dateFrom, dateTo, page, limit
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireModuleAccess('payment');
  if (!session) return jsonError('Payment module access required.', 403);

  try {
    const body = await request.json();
    const { invoiceId, paymentAmount, paymentDate, paymentMode, transactionReference, bank, remark, verify } = body;

    if (!invoiceId) {
      return jsonError('invoiceId is required.', 400);
    }

    if (!paymentAmount || paymentAmount <= 0) {
      return jsonError('paymentAmount must be greater than zero.', 400);
    }

    const user = session.fullName || session.username || session.sub || 'Admin';
    const result = await createPayment(invoiceId, {
      paymentAmount,
      paymentDate,
      paymentMode,
      transactionReference,
      bank,
      remark,
    }, user);

    if (!result.success) {
      return jsonError(result.error, 400);
    }

    if (verify && result.paymentId) {
      await updatePayment(result.paymentId, {
        'Payment Status': 'Verified',
        'Payment Mode': paymentMode || '',
        'Transaction Reference': transactionReference || '',
        'Bank': bank || '',
        'Verified By': user,
        'Remark': remark || '',
      }, user);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
