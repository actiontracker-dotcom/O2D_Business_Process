export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getInvoice, updateInvoice } from '@/lib/invoices/invoicesService';
import { handleApiError, jsonError, requireAdmin } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  try {
    const { invoiceId } = params;
    if (!invoiceId) {
      return jsonError('Invoice ID is required.', 400);
    }

    const invoice = await getInvoice(invoiceId);
    if (!invoice) {
      return jsonError('Invoice not found.', 404);
    }

    return NextResponse.json({ data: invoice });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  const session = requireAdmin();
  if (!session) return jsonError('Admin authentication required.', 401);

  try {
    const { invoiceId } = params;
    if (!invoiceId) {
      return jsonError('Invoice ID is required.', 400);
    }

    const body = await request.json();
    const { updates } = body;

    if (!updates || typeof updates !== 'object') {
      return jsonError('Request must include an "updates" object.', 400);
    }

    const result = await updateInvoice(invoiceId, updates, session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
