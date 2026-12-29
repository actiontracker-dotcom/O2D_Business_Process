import { RuleError } from '@/lib/accounts/rules.mjs';
export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import {
  getInvoices,
  getInvoicesPage,
  createInvoice,
} from '@/lib/invoices/invoicesService';
import {
  handleApiError,
  jsonError,
  requireModuleAccess,
  parseIntSafe,
} from '@/lib/apiHelpers';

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
      status,
      search,
      customer,
      invoiceStatus,
      dateRange,
      dateFrom,
      dateTo,
      page,
      limit,
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);
  try {
    const { orderId, operationId } = await request.json();
    if (!orderId) return jsonError('Order ID required', 400);
    const { readTransaction, mutateFulfillment } = await import('@/lib/fulfillment/service');
    const order = (await readTransaction(['Orders'])).db.Orders.find(row => row['Order ID'] === orderId);
    if (order?.['Fulfillment Mode']) return NextResponse.json(await mutateFulfillment({ action: 'invoice', orderId, operationId: operationId || crypto.randomUUID() }, session));
    return NextResponse.json(await createInvoice(orderId, session));
  } catch (e) {
    return e instanceof RuleError
      ? jsonError(e.message, 400)
      : jsonError('Invoice write unavailable. Refresh before retrying.', 503);
  }
}
