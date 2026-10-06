export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getInvoices, createInvoice } from '@/lib/invoices/invoicesService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const orderId = searchParams.get('orderId') || undefined;
    const data = await getInvoices({ status, orderId });
    return NextResponse.json({ data, total: data.length });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  // Order role may create an invoice from the Order workflow when stock is
  // available; Invoice/Accounts/Admin retain full invoice module access.
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);

  try {
    const body = await request.json();
    const { orderId } = body;

    if (!orderId) {
      return jsonError('orderId is required.', 400);
    }

    const result = await createInvoice(orderId, session.sub || 'Admin');

    if (!result.success) {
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
