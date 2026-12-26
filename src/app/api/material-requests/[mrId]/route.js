export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getMaterialRequest, updateMaterialRequest, resolveMaterialRequestForOrder } from '@/lib/materialRequests/materialRequestsService';
import { recheckOrderStock, getOrderWithItems, setOrderLifecycle } from '@/lib/orders/ordersService';
import { LIFECYCLE, assertTransition, isTerminal, normalizeLifecycle } from '@/lib/orders/orderLifecycle';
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
    const userName = session.name || session.sub || 'Admin';

    // Handle "Order to Company" consolidated action:
    // 1. Validate MR exists and is linked to a valid original Order ID
    // 2. Validate required procurement information
    // 3. Persist MR procurement details & item arrangements
    // 4. Transition the linked Order's persisted status to 'Order to Company'
    if (action === 'order-to-company') {
      const mrData = await getMaterialRequest(mrId);
      if (!mrData) {
        return jsonError('Material Request not found.', 404);
      }
      if (!mrData.orderId) {
        return jsonError('Material Request is not linked to an Order ID.', 400);
      }

      const orderId = mrData.orderId;
      const freshOrderData = await getOrderWithItems(orderId, { fresh: true });
      if (!freshOrderData || !freshOrderData.order) {
        return jsonError(`Linked Order ${orderId} not found.`, 404);
      }

      const currentOrderStatus = normalizeLifecycle(freshOrderData.order.orderStatus);
      if (isTerminal(currentOrderStatus)) {
        return jsonError(`Order ${orderId} is ${currentOrderStatus} and cannot be moved to Order to Company.`, 400);
      }

      if (currentOrderStatus !== LIFECYCLE.ORDER_TO_COMPANY) {
        const transition = assertTransition(currentOrderStatus, LIFECYCLE.ORDER_TO_COMPANY);
        if (!transition.ok) {
          return jsonError(transition.error, 400);
        }
      }

      const mergedUpdates = updates && typeof updates === 'object' ? { ...updates } : {};
      const vendor = String(mergedUpdates['Arranging From'] ?? mrData.arrangingFrom ?? '').trim();
      const poNo = String(mergedUpdates['Arrangement Order Number'] ?? mrData.arrangementOrderNumber ?? '').trim();
      const itemArrangements = mergedUpdates.itemArrangements || mrData.itemArrangementData || {};
      const hasArrangedItem = Object.values(itemArrangements).some(
        (entry) => Number(entry?.arrangedQty || 0) > 0 || entry?.arranged === true
      );

      if (!vendor && !poNo && !hasArrangedItem) {
        return jsonError(
          'Please enter required procurement information (Vendor / Company Name, PO Number, or arranged item quantity) before submitting Order to Company.',
          400
        );
      }

      const updateResult = await updateMaterialRequest(
        mrId,
        {
          ...mergedUpdates,
          'Details Completed': 'Yes',
        },
        userName,
        { markDetailsCompleted: true }
      );

      if (!updateResult.success) {
        return jsonError(updateResult.error || 'Failed to save Material Request procurement details.', 400);
      }

      const targetMrId = updateResult.mrId || mrId;
      const lifeResult = await setOrderLifecycle(orderId, LIFECYCLE.ORDER_TO_COMPANY, userName);
      if (!lifeResult.success) {
        return jsonError(lifeResult.error || 'Failed to update Order status to Order to Company.', 400);
      }

      const updatedMR = await getMaterialRequest(targetMrId);

      return NextResponse.json({
        success: true,
        mrId: targetMrId,
        orderId,
        orderStatus: LIFECYCLE.ORDER_TO_COMPANY,
        statusChanged: Boolean(lifeResult.changed),
        message: `Order ${orderId} status updated to Order to Company successfully.`,
        data: updatedMR,
      });
    }

    // Handle "Move Order to Processing" Action
    if (action === 'move-to-processing') {
      const mrData = await getMaterialRequest(mrId);
      if (!mrData || !mrData.orderId) {
        return jsonError('Material Request or associated Order ID not found.', 404);
      }

      const orderId = mrData.orderId;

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

    const result = await updateMaterialRequest(mrId, updates, userName);

    if (!result.success) {
      return jsonError(result.error, 400);
    }

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return handleApiError(err);
  }
}
