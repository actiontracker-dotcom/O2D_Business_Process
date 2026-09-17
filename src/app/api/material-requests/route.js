export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getMaterialRequests, createMaterialRequest } from '@/lib/materialRequests/materialRequestsService';
import { handleApiError, jsonError, requireAuth } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const data = await getMaterialRequests({ status });
    return NextResponse.json({ data, total: data.length });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireAuth(['Admin', 'Order']);
  if (!session) return jsonError('Authentication required.', 401);

  try {
    const body = await request.json();
    const { orderId, orderItemId } = body;

    if (!orderId || !orderItemId) {
      return jsonError('orderId and orderItemId are required.', 400);
    }

    const result = await createMaterialRequest(orderId, orderItemId, session.sub || 'Admin');
    
    if (!result.success) {
      return jsonError(result.error, 400, { existingMRId: result.existingMRId });
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
