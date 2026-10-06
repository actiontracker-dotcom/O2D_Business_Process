export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getMaterialRequest, updateMaterialRequest } from '@/lib/materialRequests/materialRequestsService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);
  try {
    const { mrId } = params;
    if (!mrId) {
      return jsonError('Material Request ID is required.', 400);
    }

    const data = await getMaterialRequest(mrId);
    if (!data) {
      return jsonError('Material Request not found.', 404);
    }

    return NextResponse.json({ data });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  const session = requireModuleAccess('order');
  if (!session) return jsonError('Order module access required.', 403);

  try {
    const { mrId } = params;
    if (!mrId) {
      return jsonError('Material Request ID is required.', 400);
    }

    const body = await request.json();
    const { updates } = body;

    if (!updates || typeof updates !== 'object') {
      return jsonError('Request must include an "updates" object.', 400);
    }

    const result = await updateMaterialRequest(mrId, updates, session.sub || 'Admin');
    
    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
