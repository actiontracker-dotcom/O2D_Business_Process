export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getOrderWithItems } from '@/lib/orders/ordersService';
import { getDeliveries } from '@/lib/delivery/deliveryService';
import { getDispatches } from '@/lib/dispatch/dispatchService';
import { getInvoices } from '@/lib/invoices/invoicesService';
import { getPayments } from '@/lib/payments/paymentsService';
import { getMaterialRequests } from '@/lib/materialRequests/materialRequestsService';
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

    // Fetch related module data in parallel for performance
    const [deliveries, dispatches, invoices, payments, materialRequests] = await Promise.all([
      getDeliveries({ orderId }),
      getDispatches({ orderId }),
      getInvoices({ orderId }),
      getPayments({ orderId }),
      getMaterialRequests({ orderId }),
    ]);

    // Build module data object for timeline computation
    const moduleData = {
      invoice: invoice || (invoices.length > 0 ? invoices[0] : null),
      deliveries,
      dispatches,
      invoices,
      payments,
      materialRequest: materialRequest || (materialRequests.length > 0 ? materialRequests[0] : null),
    };

    // Build timeline using centralized tracker logic
    const timeline = buildOrderTimeline(order, items, moduleData);

    return NextResponse.json({ data: timeline });
  } catch (err) {
    return handleApiError(err);
  }
}