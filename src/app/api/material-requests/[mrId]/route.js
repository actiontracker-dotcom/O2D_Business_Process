export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getMaterialRequest, updateMaterialRequest, resolveMaterialRequestForOrder } from '@/lib/materialRequests/materialRequestsService';
import { recheckOrderStock, getOrderWithItems, setOrderLifecycle } from '@/lib/orders/ordersService';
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
    const { updates, action } = body;

    // Handle "Move Order to Processing" Action
    if (action === 'move-to-processing') {
      const mrData = await getMaterialRequest(mrId);
      if (!mrData || !mrData.orderId) {
        return jsonError('Material Request or associated Order ID not found.', 404);
      }

      const orderId = mrData.orderId;
      const userName = session.sub || 'Admin';

      // 1. Force fresh inventory stock check & FIFO reservation recalculation
      await recheckOrderStock(orderId, userName);

      // 2. Read fresh order details with items
      const freshOrderData = await getOrderWithItems(orderId, { fresh: true });
      if (!freshOrderData || !freshOrderData.order) {
        return jsonError('Order data verification failed.', 400);
      }

      const { order, items, summary } = freshOrderData;
      const shortageItems = (items || []).filter((i) => (i.shortQty || 0) > 0);
      const isShort = shortageItems.length > 0 || (summary?.totalShort || 0) > 0;

      if (!isShort) {
        // Stock verified: move order to Processing and complete MR
        if (order.orderStatus !== 'Processing') {
          await setOrderLifecycle(orderId, 'Processing', userName);
        }

        await resolveMaterialRequestForOrder(orderId, userName);
        const updatedMR = await getMaterialRequest(mrId);

        return NextResponse.json({
          success: true,
          movedToProcessing: true,
          message: 'Stock verified successfully! Order moved to Processing and Material Request completed.',
          orderStatus: 'Processing',
          data: updatedMR,
        });
      }

      // Stock still short: return shortage details without moving order
      const shortSummary = shortageItems.map((i) => ({
        partNo: i.partNo || '',
        description: i.description || '',
        requiredQty: i.requiredQty || i.orderedQty || 0,
        availableQty: i.reservedQty || i.availableQty || 0,
        shortQty: i.shortQty || 0,
      }));

      return jsonError('Cannot move to Processing: Required materials are still short in inventory.', 400, {
        movedToProcessing: false,
        shortItems: shortSummary,
        totalShort: summary?.totalShort || 0,
      });
    }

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
