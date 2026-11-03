export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { checkOrderStock, getOrderWithItems } from '@/lib/orders/ordersService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function POST(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);

  try {
    const { orderId } = params;
    if (!orderId) {
      return jsonError('Order ID is required.', 400);
    }

    const result = await checkOrderStock(orderId, session.user?.name || session.user?.email || 'Admin');

    // Opt-in: return the refreshed detail in the same response. The order-detail
    // auto stock-check uses this to avoid an extra full detail round trip.
    const includeDetail = new URL(request.url).searchParams.get('includeDetail') === '1';
    if (includeDetail) {
      const data = await getOrderWithItems(orderId, { fresh: false });
      return NextResponse.json({ success: true, ...result, data });
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}