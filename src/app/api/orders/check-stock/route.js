import { NextResponse } from 'next/server';
import { requireModuleAccess, jsonError } from '@/lib/apiHelpers';
import { recalculateAllStockReservations } from '@/lib/orders/reservationService';
export const dynamic = 'force-dynamic';
export async function POST() {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);
  try {
    const summary = await recalculateAllStockReservations({ forceRefresh: true, user: session.sub });
    return NextResponse.json({ success: true, ...summary });
  } catch (e) { return jsonError(e.message, e.status || 409); }
}
