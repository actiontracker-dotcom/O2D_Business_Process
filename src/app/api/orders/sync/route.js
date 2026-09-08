export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { syncWonCustomerOrders } from '@/lib/orders/ordersService';
import { handleApiError, jsonError, requireAdmin } from '@/lib/apiHelpers';

export async function POST() {
  const session = requireAdmin();
  if (!session) return jsonError('Admin authentication required.', 401);

  try {
    const result = await syncWonCustomerOrders();
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}