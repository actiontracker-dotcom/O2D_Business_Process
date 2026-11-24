export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getInvoices, getInvoicesPage, createInvoice } from '@/lib/invoices/invoicesService';
import { handleApiError, jsonError, requireModuleAccess, parseIntSafe } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const search = searchParams.get('search') || undefined;
    const customer = searchParams.get('customer') || undefined;
    const invoiceStatus = searchParams.get('invoiceStatus') || undefined;
    const dateRange = searchParams.get('dateRange') || undefined;
    const dateFrom = searchParams.get('dateFrom') || undefined;
    const dateTo = searchParams.get('dateTo') || undefined;
    const page = parseIntSafe(searchParams.get('page'), 1);
    const limit = parseIntSafe(searchParams.get('limit'), 20);

    const result = await getInvoicesPage({
      status, search, customer, invoiceStatus, dateRange, dateFrom, dateTo, page, limit
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  // Order or Invoice role may create an invoice from the Order workflow when stock is
  // available; Invoice/Accounts/Admin retain full invoice module access.
  const session = requireModuleAccess('invoice') || requireModuleAccess('order');
  if (!session) return jsonError('Invoice or Order module access required.', 403);

  try {
    const body = await request.json();
    const { orderId, confirmPreviousOutstanding } = body;

    if (!orderId) {
      return jsonError('orderId is required.', 400);
    }

    const result = await createInvoice(orderId, session.sub || 'Admin', {
      confirmPreviousOutstanding: Boolean(confirmPreviousOutstanding),
    });

    if (!result.success) {
      if (result.requiresConfirmation) {
        return NextResponse.json({
          success: false,
          requiresConfirmation: true,
          error: result.error,
          previousOutstanding: result.previousOutstanding,
          unpaidOrders: result.unpaidOrders,
          customerName: result.customerName,
          orderId: result.orderId,
        }, { status: 400 });
      }
      return jsonError(result.error, 400, {
        existingInvoiceId: result.existingInvoiceId,
        existingInvoiceNumber: result.existingInvoiceNumber,
      });
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
