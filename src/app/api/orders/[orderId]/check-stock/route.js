export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { checkOrderStock } from '@/lib/orders/ordersService';
import { handleApiError, jsonError, requireAdmin } from '@/lib/apiHelpers';

export async function POST(request, { params }) {
  const session = requireAdmin();
  if (!session) return jsonError('Admin authentication required.', 401);

  try {
    const { orderId } = params;
    if (!orderId) {
      return jsonError('Order ID is required.', 400);
    }

    const result = await checkOrderStock(orderId, session.user?.name || session.user?.email || 'Admin');
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}