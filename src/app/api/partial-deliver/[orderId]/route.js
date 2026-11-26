export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';
import { getOrderById } from '@/lib/orders/ordersService';
import { getOrderDispatchSummary, getDispatches } from '@/lib/dispatch/dispatchService';
import { getDeliveries } from '@/lib/delivery/deliveryService';
import { getFinancialSummaryEngine } from '@/lib/payments/financialSummaryService';

export async function GET(request, { params }) {
  const session = requireModuleAccess('partialDeliver') || requireModuleAccess('delivery') || requireModuleAccess('dispatch');
  if (!session) return jsonError('Partial Deliver access required.', 403);

  try {
    const { orderId } = params;
    if (!orderId) return jsonError('Order ID is required.', 400);

    const order = await getOrderById(orderId);
    if (!order) return jsonError(`Order "${orderId}" not found.`, 404);

    const [summary, dispatches, deliveries, finEngine] = await Promise.all([
      getOrderDispatchSummary(orderId),
      getDispatches({ orderId }),
      getDeliveries({ orderId }),
      getFinancialSummaryEngine().catch(() => null),
    ]);

    let finSummary = { status: 'UNPAID', outstandingAmount: 0, label: 'Unpaid' };
    if (finEngine) {
      try {
        finSummary = finEngine.getOrderFinancialSummary(orderId);
      } catch (_) {}
    }

    return NextResponse.json({
      data: {
        order: {
          ...order,
          financialSummary: finSummary,
        },
        summary,
        dispatches,
        deliveries,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
