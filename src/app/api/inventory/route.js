export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { queryInventory, updateInventoryRecord } from '@/lib/inventory/inventoryService';
import { recheckMaterialRequiredOrders } from '@/lib/orders/ordersService';
import { serializeRecords } from '@/lib/inventory/serializeRecord';
import { handleApiError, jsonError, requireAuth, requireModuleAccess, parseIntSafe } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activityLog';

export async function GET(request) {
  const session = requireModuleAccess('inventory');
  if (!session) return jsonError('Inventory module access required.', 403);
  try {
    const { searchParams } = new URL(request.url);

    const search = searchParams.get('search') || '';
    const sortBy = searchParams.get('sortBy') || 'partNo';
    const sortDir = searchParams.get('sortDir') || 'asc';
    const page = parseIntSafe(searchParams.get('page'), 1);
    const pageSize = Math.min(parseIntSafe(searchParams.get('pageSize'), 25), 200);

    const filters = {
      group: searchParams.get('group') || undefined,
      subGroup: searchParams.get('subGroup') || undefined,
      hsnCode: searchParams.get('hsnCode') || undefined,
      partNo: searchParams.get('partNo') || undefined,
      description: searchParams.get('description') || undefined,
      location: searchParams.get('location') || undefined,
      stockStatus: searchParams.getAll('stockStatus').length ? searchParams.getAll('stockStatus') : undefined,
      needToOrder: searchParams.get('needToOrder') === 'true' ? true : undefined,
      pendingHO: searchParams.get('pendingHO') === 'true' ? true : undefined,
      minQty: searchParams.get('minQty') || undefined,
      maxQty: searchParams.get('maxQty') || undefined,
      minValue: searchParams.get('minValue') || undefined,
      maxValue: searchParams.get('maxValue') || undefined,
      minimumQtyRequired: searchParams.get('minimumQtyRequired') || undefined,
      lastPurchaseFrom: searchParams.get('lastPurchaseFrom') || undefined,
      lastPurchaseTo: searchParams.get('lastPurchaseTo') || undefined,
      applicableFrom: searchParams.get('applicableFrom') || undefined,
      applicableTo: searchParams.get('applicableTo') || undefined,
    };

    const { records, pagination } = await queryInventory({ search, filters, sortBy, sortDir, page, pageSize });

    return NextResponse.json({
      data: serializeRecords(records),
      pagination,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(request) {
  return jsonError('Inventory is read-only; Tally owns physical stock.', 405);
  const session = requireModuleAccess('inventory');
  if (!session) return jsonError('Inventory module access required.', 403);

  try {
    const body = await request.json();
    const { partNo, updates } = body;
    if (!partNo || !updates || typeof updates !== 'object') {
      return jsonError('Request must include "partNo" and an "updates" object.', 400);
    }

    const result = await updateInventoryRecord(partNo, updates);

    logActivity({
      type: 'Part Updated',
      user: session.sub,
      message: `Updated Part ${partNo}`,
      meta: { partNo, fields: Object.keys(updates) },
    });

    let autoRecheck = null;
    try {
      autoRecheck = await recheckMaterialRequiredOrders(session.sub || 'System');
    } catch (err) {
      console.warn('[inventory/update] Auto stock recheck failed:', err.message);
    }

    return NextResponse.json({ success: true, ...result, autoRecheck });
  } catch (err) {
    return handleApiError(err);
  }
}
