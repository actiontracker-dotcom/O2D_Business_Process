export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getInvoiceItems, addInvoiceItem, deleteAllInvoiceItems } from '@/lib/invoices/invoiceItemsService';
import { recalculateInvoiceTotals } from '@/lib/invoices/invoicesService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);
  try {
    const { invoiceId } = params;
    if (!invoiceId) return jsonError('Invoice ID is required.', 400);

    const items = await getInvoiceItems(invoiceId);
    return NextResponse.json({ data: items });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request, { params }) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);

  try {
    const { invoiceId } = params;
    if (!invoiceId) return jsonError('Invoice ID is required.', 400);

    const body = await request.json();
    const result = await addInvoiceItem(invoiceId, body, session.sub || 'Admin');
    await recalculateInvoiceTotals(invoiceId);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request, { params }) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);

  try {
    const { invoiceId } = params;
    if (!invoiceId) return jsonError('Invoice ID is required.', 400);

    const result = await deleteAllInvoiceItems(invoiceId);
    await recalculateInvoiceTotals(invoiceId);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
