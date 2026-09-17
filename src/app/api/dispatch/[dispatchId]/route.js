export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getDispatch, updateDispatch, checkDispatchEligibility } from '@/lib/dispatch/dispatchService';
import { handleApiError, jsonError, requireAuth } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);
  try {
    const { dispatchId } = params;
    if (!dispatchId) {
      return jsonError('Dispatch ID is required.', 400);
    }

    const dispatch = await getDispatch(dispatchId);
    if (!dispatch) {
      return jsonError('Dispatch not found.', 404);
    }

    return NextResponse.json({ data: dispatch });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  const session = requireAuth(['Admin', 'Logistics']);
  if (!session) return jsonError('Authentication required.', 401);

  try {
    const { dispatchId } = params;
    if (!dispatchId) {
      return jsonError('Dispatch ID is required.', 400);
    }

    const body = await request.json();
    const { updates } = body;

    if (!updates || typeof updates !== 'object') {
      return jsonError('Request must include an "updates" object.', 400);
    }

    const result = await updateDispatch(dispatchId, updates, session.sub || 'Admin');

    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
