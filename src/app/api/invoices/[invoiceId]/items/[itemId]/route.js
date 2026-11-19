export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { updateInvoiceItem, deleteInvoiceItem } from '@/lib/invoices/invoiceItemsService';
import { recalculateInvoiceTotals } from '@/lib/invoices/invoicesService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function PATCH(request, { params }) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);

  try {
    const { invoiceId, itemId } = params;
    if (!itemId) return jsonError('Invoice Item ID is required.', 400);

    const body = await request.json();
    const { updates } = body;
    if (!updates || typeof updates !== 'object') {
      return jsonError('updates object is required.', 400);
    }

    const result = await updateInvoiceItem(itemId, updates, session.sub || 'Admin');
    if (!result.success) return jsonError(result.error, 400);
    if (invoiceId) {
      await recalculateInvoiceTotals(invoiceId);
    }
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request, { params }) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);

  try {
    const { invoiceId, itemId } = params;
    if (!itemId) return jsonError('Invoice Item ID is required.', 400);

    const result = await deleteInvoiceItem(itemId);
    if (!result.success) return jsonError(result.error, 400);
    if (invoiceId) {
      await recalculateInvoiceTotals(invoiceId);
    }
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
