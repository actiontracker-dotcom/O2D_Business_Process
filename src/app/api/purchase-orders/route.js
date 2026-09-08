export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getPurchaseOrders, createPurchaseOrder } from '@/lib/purchaseOrders/purchaseOrdersService';
import { handleApiError, jsonError, requireAdmin } from '@/lib/apiHelpers';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const data = await getPurchaseOrders({ status });
    return NextResponse.json({ data, total: data.length });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireAdmin();
  if (!session) return jsonError('Admin authentication required.', 401);

  try {
    const body = await request.json();
    const { materialRequestId } = body;

    if (!materialRequestId) {
      return jsonError('materialRequestId is required.', 400);
    }

    const result = await createPurchaseOrder(materialRequestId, session.sub || 'Admin');
    
    if (!result.success) {
      return jsonError(result.error, 400, { 
        existingPOId: result.existingPOId, 
        existingPONumber: result.existingPONumber 
      });
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
