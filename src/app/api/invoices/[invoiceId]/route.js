export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getInvoice, updateInvoice } from '@/lib/invoices/invoicesService';
import { getInvoiceItems } from '@/lib/invoices/invoiceItemsService';
import { getRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { parseText, parseNumberOrZero } from '@/lib/googleSheets/sheetHelpers';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);
  try {
    const { invoiceId } = params;
    if (!invoiceId) {
      return jsonError('Invoice ID is required.', 400);
    }

    const invoice = await getInvoice(invoiceId);
    if (!invoice) {
      return jsonError('Invoice not found.', 404);
    }

    // Resolve customer name from Order → Customer relationship
    let customerName = '';
    if (invoice.orderId) {
      try {
        const orderRows = await getRows(SHEET_NAMES.ORDERS);
        const orderRow = orderRows.find((r) => parseText(r['Order ID']) === invoice.orderId);
        if (orderRow) {
          customerName = parseText(orderRow['Customer Name']) || '';
        }
      } catch { /* order not found */ }
    }

    // Load invoice items
    let items = [];
    try {
      items = await getInvoiceItems(invoiceId);
    } catch { /* no items sheet yet */ }

    // FALLBACK: If invoice has no items but has an orderId, load Order_Items
    // This handles invoices created before Invoice_Items was populated
    if (items.length === 0 && invoice.orderId) {
      try {
        const orderItemRows = await getRows(SHEET_NAMES.ORDER_ITEMS);
        const matchingOrderItems = orderItemRows.filter(
          (r) => parseText(r['Order ID']) === invoice.orderId
        );
        items = matchingOrderItems.map((r) => ({
          invoiceItemId: '',
          invoiceId: invoiceId,
          orderItemId: parseText(r['Order Item ID']),
          partNo: parseText(r['Part No']),
          description: parseText(r['Description']),
          hsnCode: parseText(r['HSN Code']),
          uom: parseText(r['UOM']),
          quantity: parseNumberOrZero(r['Ordered Qty']),
          unitPrice: parseNumberOrZero(r['Unit Price']),
          discount: parseNumberOrZero(r['Discount']),
          gstRate: parseNumberOrZero(r['GST Rate']),
          basicAmount: parseNumberOrZero(r['Basic Amount']),
          gstAmount: parseNumberOrZero(r['GST Amount']),
          totalAmount: parseNumberOrZero(r['Total Amount']),
          source: 'Order Item',
        }));
      } catch { /* order items not available */ }
    }

    return NextResponse.json({ data: { ...invoice, customerName, items } });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  const session = requireModuleAccess('invoice');
  if (!session) return jsonError('Invoice module access required.', 403);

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
