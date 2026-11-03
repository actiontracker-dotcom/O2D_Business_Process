export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getMaterialRequests, createMaterialRequest } from '@/lib/materialRequests/materialRequestsService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;
    const orderId = searchParams.get('orderId') || undefined;
    const data = await getMaterialRequests({ status, orderId });
    return NextResponse.json({ data, total: data.length });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);

  try {
    const body = await request.json();
    const { orderId } = body;

    if (!orderId || typeof orderId !== 'string' || !orderId.trim()) {
      return jsonError('orderId is required.', 400);
    }

    const result = await createMaterialRequest(orderId.trim(), session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.error, 400, { existingMRId: result.existingMRId });
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
