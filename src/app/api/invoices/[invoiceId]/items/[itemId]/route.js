export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { updateInvoiceItem, deleteInvoiceItem } from '@/lib/invoices/invoiceItemsService';
import { handleApiError, jsonError, requireAuth } from '@/lib/apiHelpers';

export async function PATCH(request, { params }) {
  const session = requireAuth(['Admin', 'Accounts', 'Invoice']);
  if (!session) return jsonError('Authentication required.', 401);

  try {
    const { itemId } = params;
    if (!itemId) return jsonError('Invoice Item ID is required.', 400);

    const body = await request.json();
    const { updates } = body;
    if (!updates || typeof updates !== 'object') {
      return jsonError('updates object is required.', 400);
    }

    const result = await updateInvoiceItem(itemId, updates, session.sub || 'Admin');
    if (!result.success) return jsonError(result.error, 400);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request, { params }) {
  const session = requireAuth(['Admin', 'Accounts', 'Invoice']);
  if (!session) return jsonError('Authentication required.', 401);

  try {
    const { itemId } = params;
    if (!itemId) return jsonError('Invoice Item ID is required.', 400);

    const result = await deleteInvoiceItem(itemId);
    if (!result.success) return jsonError(result.error, 400);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
