export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { handleApiError, jsonError, requireModuleAccess, parseIntSafe } from '@/lib/apiHelpers';
import {getFinancialSummaryEngine} from '@/lib/payments/financialSummaryService';
import { getOrders } from '@/lib/orders/ordersService';
import { getOrderDispatchSummary, getDispatches } from '@/lib/dispatch/dispatchService';
import { getDeliveries } from '@/lib/delivery/deliveryService';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';

export async function GET(request) {
  const session = requireModuleAccess('partialDeliver') || requireModuleAccess('delivery') || requireModuleAccess('dispatch');
  if (!session) return jsonError('Partial Deliver access required.', 403);

  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search') || '';
    const customer = searchParams.get('customer') || '';
    const dateRange = searchParams.get('dateRange') || 'All';
    const dateFromParam = searchParams.get('dateFrom') || '';
    const dateToParam = searchParams.get('dateTo') || '';
    const page = parseIntSafe(searchParams.get('page'), 1);
    const limit = parseIntSafe(searchParams.get('limit'), 20);

    const { dateFrom, dateTo } = resolveDateRange(dateRange, dateFromParam, dateToParam);

    // Load all orders
    const [all,engine] = await Promise.all([getOrders({status:'all'}),getFinancialSummaryEngine()]);
    const allOrders = all.filter(o=>o.fulfillmentMode || ['Dispatch','Delivery','Partially Delivered'].includes(o.orderStatus));

    // Calculate partial delivery summaries
    const summaries = await Promise.all(
      allOrders.map(async (order) => {
        const summary = await getOrderDispatchSummary(order.orderId);
        return {
          order,
          summary,
        };
      })
    );

    // Filter orders that have partial deliveries (delivered > 0 AND pending > 0 OR orderStatus === 'Partially Delivered')
    const partialDeliverOrders = summaries.filter(({ order, summary }) => {
      const isPartiallyDelivered = !!order.fulfillmentMode ||
        order.orderStatus === 'Partially Delivered' ||
        (summary.totalDelivered > 0 && summary.totalPendingDelivery > 0) ||
        (summary.totalDispatched > 0 && summary.totalPendingDelivery > 0);

      if (!isPartiallyDelivered) return false;

      // Apply search filter
      if (search) {
        const term = search.trim().toLowerCase();
        const searchable = [
          order.orderId,
          order.orderNumber,
          order.customerName,
          order.orderStatus,
        ]
          .join(' ')
          .toLowerCase();
        if (!searchable.includes(term)) return false;
      }

      // Apply customer filter
      if (customer) {
        const term = customer.trim().toLowerCase();
        if (!(order.customerName || '').toLowerCase().includes(term)) return false;
      }

      // Apply date filter
      if (!isDateInRange(order.orderDate, dateFrom, dateTo)) {
        return false;
      }

      return true;
    });

    const total = partialDeliverOrders.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const clampedPage = Math.min(Math.max(page, 1), totalPages);
    const start = (clampedPage - 1) * limit;

    const sliced = partialDeliverOrders.slice(start, start + limit);

    // Enrich sliced items with dispatch & delivery date info
    const enrichedData = await Promise.all(
      sliced.map(async ({ order, summary }) => {
        const [dispatches, deliveries] = await Promise.all([
          getDispatches({ orderId: order.orderId }),
          getDeliveries({ orderId: order.orderId }),
        ]);

        const lastDispatchDate = dispatches.length > 0 ? dispatches[0].dispatchDate : '—';
        const lastDeliveryDate = deliveries.length > 0 ? deliveries[0].deliveryDate : '—';

        return {
          orderId: order.orderId,
          orderNumber: order.orderNumber || order.orderId,
          customerName: order.customerName,
          orderDate: order.orderDate,
          totalProducts: summary.totalOrdered,
          dispatchedQuantity: summary.totalDispatched,
          deliveredQuantity: summary.totalDelivered,
          pendingDispatch: summary.totalPendingDispatch,
          inTransit: summary.totalInTransit,
          pendingDelivery: summary.totalPendingDelivery,
          paymentStatus: engine.getOrderFinancialSummary(order.orderId).label,
          orderStatus: order.orderStatus || 'Partially Delivered',
          lastDispatchDate,
          lastDeliveryDate,
          expectedDeliveryDate: order.expectedDeliveryDate || '—',
          totalOrderAmount: order.totalOrderAmount || 0,
        };
      })
    );

    const customers = [...new Set(allOrders.map((o) => o.customerName).filter(Boolean))].sort();

    return NextResponse.json({
      data: enrichedData,
      total,
      pagination: {
        page: clampedPage,
        limit,
        total,
        totalPages,
        hasNextPage: clampedPage < totalPages,
        hasPreviousPage: clampedPage > 1,
      },
      filterOptions: { customers },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
