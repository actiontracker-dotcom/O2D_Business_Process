export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getOrderWithItems } from '@/lib/orders/ordersService';
import { getDeliveries } from '@/lib/delivery/deliveryService';
import { getDispatches } from '@/lib/dispatch/dispatchService';
import { getInvoices } from '@/lib/invoices/invoicesService';
import { getPayments } from '@/lib/payments/paymentsService';
import { getMaterialRequests } from '@/lib/materialRequests/materialRequestsService';
import { getOrderActivity } from '@/lib/activityLog';
import { buildOrderTimeline } from '@/lib/orders/orderTracker';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);

  try {
    const { orderId } = params;
    if (!orderId) {
      return jsonError('Order ID is required.', 400);
    }

    const fresh = new URL(request.url).searchParams.get('fresh') === '1';
    const orderData = await getOrderWithItems(orderId, { fresh });
    if (!orderData) {
      return jsonError('Order not found.', 404);
    }

    const { order, items, summary, invoice, materialRequest } = orderData;

    // Fetch related module data in parallel for performance. The Activity_Log
    // read is best-effort — a missing log must never break the timeline, it
    // only means fewer recorded step dates.
    const [deliveries, dispatches, invoices, payments, materialRequests, activity] = await Promise.all([
      getDeliveries({ orderId }),
      getDispatches({ orderId }),
      getInvoices({ orderId, forceRefresh: fresh }),
      getPayments({ orderId }),
      getMaterialRequests({ orderId }),
      getOrderActivity(orderId).catch(() => []),
    ]);

    // The order-detail invoice reference carries no invoiceDate — prefer the
    // fully serialized invoice record (which has it) resolved by Invoice ID.
    const invoiceRecord = invoice
      ? (invoices.find((inv) => inv.invoiceId === invoice.invoiceId) || invoice)
      : (invoices.length > 0 ? invoices[0] : null);

    // Build module data object for timeline computation
    const moduleData = {
      invoice: invoiceRecord,
      deliveries,
      dispatches,
      invoices,
      payments,
      activity,
      materialRequest: materialRequest || (materialRequests.length > 0 ? materialRequests[0] : null),
    };

    // Build timeline using centralized tracker logic
    const timeline = buildOrderTimeline(order, items, moduleData);

    return NextResponse.json({ data: timeline });
  } catch (err) {
    return handleApiError(err);
  }
}
