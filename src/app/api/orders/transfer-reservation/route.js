export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { transferReservedStock } from '@/lib/orders/reservationService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function POST(request) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);

  // Admin-only permission check
  if (session.role !== 'Admin') {
    return jsonError('Admin permission required to transfer reserved stock.', 403);
  }

  try {
    const body = await request.json();
    const { sourceOrderId, destOrderId, partNo, transferQty, reason } = body;

    const result = await transferReservedStock({
      sourceOrderId,
      destOrderId,
      partNo,
      transferQty,
      reason,
      user: session.username || session.sub || 'Admin',
    });

    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
