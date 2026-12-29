export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getDispatches, getDispatchesPage, createDispatch, checkDispatchEligibility } from '@/lib/dispatch/dispatchService';
import { handleApiError, jsonError, requireModuleAccess, parseIntSafe } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('dispatch');
  if (!session) return jsonError('Dispatch module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const search = searchParams.get('search') || undefined;
    const customer = searchParams.get('customer') || undefined;
    const transporter = searchParams.get('transporter') || undefined;
    const dispatchStatus = searchParams.get('dispatchStatus') || undefined;
    const dateRange = searchParams.get('dateRange') || undefined;
    const dateFrom = searchParams.get('dateFrom') || undefined;
    const dateTo = searchParams.get('dateTo') || undefined;
    const page = parseIntSafe(searchParams.get('page'), 1);
    const limit = parseIntSafe(searchParams.get('limit'), 20);

    const result = await getDispatchesPage({
      status, search, customer, transporter, dispatchStatus, dateRange, dateFrom, dateTo, page, limit
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireModuleAccess('dispatch');
  if (!session) return jsonError('Dispatch module access required.', 403);

  try {
    const body = await request.json();
    const { orderId, invoiceId, dispatchQty, dispatchDate, dispatchNumber, transporter, vehicleNumber, lrNumber, dispatchAddress, preparedBy, remark, items } = body;

    if (!orderId) {
      return jsonError('orderId is required.', 400);
    }
    if (/^FI-/.test(invoiceId || '')) {
      const { readTransaction, mutateFulfillment } = await import('@/lib/fulfillment/service');
      const tx = await readTransaction(['Invoice_Items']);
      const lines = tx.db.Invoice_Items.filter(line => line['Invoice ID'] === invoiceId);
      const selections = Array.isArray(items) && items.length ? items.map(item => {
        const line = lines.find(row => row['Invoice Item ID'] === item.invoiceItemId || row['Order Item ID'] === item.orderItemId);
        return { id: line?.['Invoice Item ID'], qty: Number(item.qty ?? item.dispatchQty), location: item.location || 'A RAIPUR' };
      }) : lines.map(line => ({ id: line['Invoice Item ID'], qty: Number(line.Quantity), location: 'A RAIPUR' }));
      return NextResponse.json(await mutateFulfillment({ action: 'dispatch', orderId, invoiceId, operationId: body.operationId || crypto.randomUUID(), items: selections, transporter, vehicle: vehicleNumber, lr: lrNumber, address: dispatchAddress, reason: remark }, session));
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
      items,
    }, session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.errors.join('; '), 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
