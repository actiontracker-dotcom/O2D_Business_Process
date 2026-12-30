export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getDispatch, updateDispatch, saveFulfillmentDispatchDetails, checkDispatchEligibility, moveToDelivery } from '@/lib/dispatch/dispatchService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';

export async function GET(request, { params }) {
  const session = requireModuleAccess('dispatch');
  if (!session) return jsonError('Dispatch module access required.', 403);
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

export async function POST(request, { params }) {
  const session = requireModuleAccess('dispatch');
  if (!session) return jsonError('Dispatch module access required.', 403);

  try {
    const { dispatchId } = params;
    if (!dispatchId) {
      return jsonError('Dispatch ID is required.', 400);
    }

    const verifier = session.user?.fullName || session.user?.username || session.sub || 'Admin';
    const result = await moveToDelivery(dispatchId, verifier);

    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  const session = requireModuleAccess('dispatch');
  if (!session) return jsonError('Dispatch module access required.', 403);

  try {
    const { dispatchId } = params;
    if (!dispatchId) {
      return jsonError('Dispatch ID is required.', 400);
    }

    const body = await request.json();

    if (body.action === 'saveDispatchInfo') {
      const verifier = session.user?.fullName || session.user?.username || session.sub || 'Admin';
      const result = await saveFulfillmentDispatchDetails(dispatchId, body.updates || body, verifier);
      if (!result.success) {
        return jsonError(result.error, 400);
      }
      return NextResponse.json({ success: true, ...result });
    }

    if (body.action === 'move-to-delivery' || body.moveToDelivery) {
      const verifier = session.user?.fullName || session.user?.username || session.sub || 'Admin';
      const result = await moveToDelivery(dispatchId, verifier);
      if (!result.success) {
        return jsonError(result.error, 400);
      }
      return NextResponse.json({ success: true, ...result });
    }

    const { updates } = body;

    if (!updates || typeof updates !== 'object') {
      return jsonError('Request must include an "updates" object or action.', 400);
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
