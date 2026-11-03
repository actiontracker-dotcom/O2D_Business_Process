export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { syncWonCustomerOrders } from '@/lib/orders/ordersService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function POST() {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);

  try {
    const result = await syncWonCustomerOrders();
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}