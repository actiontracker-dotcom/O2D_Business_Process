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
import { handleApiError, jsonError, requireAuth } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);

  try {
    const { orderId } = params;
    if (!orderId) {
      return jsonError('Order ID is required.', 400);
    }

    // Fetch order with items (includes summary, invoice, materialRequest)
    const orderData = await getOrderWithItems(orderId);
    if (!orderData) {
      return jsonError('Order not found.', 404);
    }

    const { order, items, summary, invoice, materialRequest } = orderData;

    // Fetch related module data in parallel for performance. The Activity_Log
    // read is best-effort — a missing log must never break the timeline, it
    // only means fewer recorded step dates.
    const [deliveries, dispatches, invoices, paymentsAll, materialRequestsAll, activity] = await Promise.all([
      getDeliveries({ orderId }),
      getDispatches({ orderId }),
      getInvoices({ orderId }),
      getPayments({}),
      getMaterialRequests({}),
      getOrderActivity(orderId).catch(() => []),
    ]);

    // getPayments/getMaterialRequests do not filter by Order ID — narrow the
    // lists so a step date can never come from another order's records.
    const payments = paymentsAll.filter((p) => p.orderId === orderId);
    const materialRequests = materialRequestsAll.filter((mr) => mr.orderId === orderId);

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
