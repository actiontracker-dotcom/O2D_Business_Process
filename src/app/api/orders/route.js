export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getOrders } from '@/lib/orders/ordersService';
import { handleApiError } from '@/lib/apiHelpers';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const data = await getOrders({ status });
    return NextResponse.json({ data, total: data.length });
  } catch (err) {
    return handleApiError(err);
  }
}