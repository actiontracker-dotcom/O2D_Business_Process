import { readSheet, getRows, updateRow, updateRows, ensureColumns } from '../googleSheets/googleSheetsService.js';
import { SHEET_NAMES } from '../googleSheets/sheetConfig.js';
import { parseNumber, parseNumberOrZero, parseText } from '../googleSheets/sheetHelpers.js';
import { logActivity } from '../activityLog.js';
import { loadInventory } from '../inventory/inventoryService.js';
import { LIFECYCLE, normalizeLifecycle, isStockCheckProtected, stageForStatus, assertTransition } from './orderLifecycle.js';
import { createMaterialRequest, resolveMaterialRequestForOrder } from '../materialRequests/materialRequestsService.js';
import { stockReservationMutex } from '../utils/mutex.js';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

/**
 * Ensures 'Manual Reserved Qty' exists on Order_Items header.
 */
export async function ensureReservationColumns() {
  await ensureColumns(SHEET_NAMES.ORDER_ITEMS, ['Manual Reserved Qty']);
}

/**
 * Parse an Order Date / Created Date into a comparable value for FIFO sorting.
 * Format can be DD-MM-YYYY, YYYY-MM-DD, or Excel serial.
 */
function parseDateForSort(dateStr, fallbackId = '') {
  if (!dateStr) return `9999-99-99_${fallbackId}`;
  const s = String(dateStr).trim();
  if (!s) return `9999-99-99_${fallbackId}`;

  // ISO format YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return `${s.slice(0, 10)}_${fallbackId}`;
  }

  // DD-MM-YYYY format
  if (/^\d{1,2}-\d{1,2}-\d{4}/.test(s)) {
    const parts = s.split('-');
    const day = parts[0].padStart(2, '0');
    const month = parts[1].padStart(2, '0');
    const year = parts[2].slice(0, 4);
    return `${year}-${month}-${day}_${fallbackId}`;
  }

  return `${s}_${fallbackId}`;
}

/**
 * Internal un-mutexed stock recalculation logic.
 */
async function _executeStockRecalculation({ forceRefresh = false, user = 'System' } = {}) {
  await ensureReservationColumns();
  const today = todaySheetDate();

  // 1. Load physical inventory (fresh or cached)
  const { records: inventoryRecords } = await loadInventory({ forceRefresh });
  const physicalStockMap = new Map();
  for (const record of inventoryRecords) {
    if (record.hasPartNo) {
      const key = record.partNo.trim().toLowerCase();
      if (!physicalStockMap.has(key)) {
        physicalStockMap.set(key, parseNumberOrZero(record.calc.totalQty));
      }
    }
  }

  // 2. Load Orders and Order Items
  const [orderHeaderRead, itemHeaderRead] = await Promise.all([
    readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true }),
    readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true }),
  ]);

  const orderRows = orderHeaderRead.dataRows.map((r, idx) => {
    const obj = {};
    orderHeaderRead.headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
      if (original) obj[original] = r[colIndex];
      if (baseNormalized) obj[baseNormalized] = r[colIndex];
    });
    return { ...obj, __rowIndex: idx };
  });

  const itemRows = itemHeaderRead.dataRows.map((r, idx) => {
    const obj = {};
    itemHeaderRead.headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
      if (original) obj[original] = r[colIndex];
      if (baseNormalized) obj[baseNormalized] = r[colIndex];
    });
    return { ...obj, __rowIndex: idx };
  });

  // Map items by Order ID
  const itemsByOrder = new Map();
  for (const irow of itemRows) {
    const oid = parseText(irow['Order ID'] || irow['order id']);
    if (!oid) continue;
    if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
    itemsByOrder.get(oid).push(irow);
  }

  // 3. Separate Active Orders vs Terminal Orders
  const activeOrders = [];
  for (const orow of orderRows) {
    const oid = parseText(orow['Order ID'] || orow['order id']);
    if (!oid) continue;
    const status = normalizeLifecycle(parseText(orow['Order Status'] || orow['order status']));
    if (status === LIFECYCLE.DELIVERED || status === LIFECYCLE.CANCELLED || status === LIFECYCLE.CLOSED) {
      continue;
    }
    activeOrders.push({
      ...orow,
      orderId: oid,
      status,
      dateSortKey: parseDateForSort(orow['Order Date'] || orow['Created Date'], oid),
    });
  }

  // Sort active orders by FIFO (Oldest Date first, tie-breaker: Order ID)
  activeOrders.sort((a, b) => a.dateSortKey.localeCompare(b.dateSortKey));

  // Track remaining unreserved physical stock per part
  const remainingStockMap = new Map(physicalStockMap);

  // 4. Pass 1: Deduct committed stock for post-invoice orders
  for (const ord of activeOrders) {
    if (isStockCheckProtected(ord.status) && ord.status !== LIFECYCLE.WON) {
      const items = itemsByOrder.get(ord.orderId) || [];
      for (const item of items) {
        const partNo = parseText(item['Part No'] || item['part no']).trim().toLowerCase();
        if (!partNo) continue;
        const reqQty = parseNumberOrZero(item['Required Qty'] || item['required qty']) || parseNumberOrZero(item['Ordered Qty'] || item['ordered qty']);
        const resQty = parseNumberOrZero(item['Reserved Qty'] || item['reserved qty']) || reqQty;
        const currentUnreserved = remainingStockMap.get(partNo) || 0;
        remainingStockMap.set(partNo, Math.max(0, currentUnreserved - resQty));
      }
    }
  }

  // 5. Pass 2: Honor persistent Manual Reservation Overrides
  const preInvoiceOrders = activeOrders.filter((ord) => !isStockCheckProtected(ord.status) || ord.status === LIFECYCLE.WON);
  const manualAllocations = new Map(); // orderItemId -> manualReservedQty

  for (const ord of preInvoiceOrders) {
    const items = itemsByOrder.get(ord.orderId) || [];
    for (const item of items) {
      const itemId = parseText(item['Order Item ID'] || item['order item id']);
      const partNo = parseText(item['Part No'] || item['part no']).trim().toLowerCase();
      const manualQty = parseNumberOrZero(item['Manual Reserved Qty'] || item['manual reserved qty']);
      if (itemId && partNo && manualQty > 0) {
        const reqQty = parseNumberOrZero(item['Required Qty'] || item['required qty']) || parseNumberOrZero(item['Ordered Qty'] || item['ordered qty']);
        const currentUnreserved = remainingStockMap.get(partNo) || 0;
        const lockQty = Math.min(reqQty, Math.min(manualQty, currentUnreserved));
        manualAllocations.set(itemId, lockQty);
        remainingStockMap.set(partNo, Math.max(0, currentUnreserved - lockQty));
      }
    }
  }

  // 6. Pass 3: FIFO Stock Allocation
  const itemUpdates = [];
  const orderUpdates = [];
  const movedToProcessing = [];
  const movedToMR = [];

  for (const ord of preInvoiceOrders) {
    const items = itemsByOrder.get(ord.orderId) || [];
    let orderHasShortage = false;

    for (const item of items) {
      const itemId = parseText(item['Order Item ID'] || item['order item id']);
      const partNo = parseText(item['Part No'] || item['part no']).trim().toLowerCase();
      const requiredQty = parseNumberOrZero(item['Required Qty'] || item['required qty']) || parseNumberOrZero(item['Ordered Qty'] || item['ordered qty']);

      const manualLock = manualAllocations.get(itemId) || 0;
      const currentUnreserved = partNo ? (remainingStockMap.get(partNo) || 0) : 0;

      const neededBeyondManual = Math.max(requiredQty - manualLock, 0);
      const fifoAllocated = Math.min(neededBeyondManual, currentUnreserved);

      const reservedQty = manualLock + fifoAllocated;
      const shortQty = Math.max(requiredQty - reservedQty, 0);

      if (partNo) {
        remainingStockMap.set(partNo, Math.max(0, currentUnreserved - fifoAllocated));
      }

      let fulfillmentType = '';
      let itemStatus = '';
      if (shortQty === 0) {
        fulfillmentType = 'Full Stock';
        itemStatus = 'Ready';
      } else if (reservedQty > 0) {
        fulfillmentType = 'Partial Stock';
        itemStatus = 'Material Required';
        orderHasShortage = true;
      } else {
        fulfillmentType = 'Material Required';
        itemStatus = 'Material Required';
        orderHasShortage = true;
      }

      const availableQty = currentUnreserved;

      const existingReserved = parseNumberOrZero(item['Reserved Qty'] || item['reserved qty']);
      const existingShort = parseNumberOrZero(item['Short Qty'] || item['short qty']);
      const existingFulfillment = parseText(item['Fulfillment Type'] || item['fulfillment type']);
      const existingStatus = parseText(item['Item Status'] || item['item status']);
      const existingManual = parseNumberOrZero(item['Manual Reserved Qty'] || item['manual reserved qty']);

      const changed =
        existingReserved !== reservedQty ||
        existingShort !== shortQty ||
        existingFulfillment !== fulfillmentType ||
        existingStatus !== itemStatus ||
        existingManual !== manualLock;

      if (changed) {
        itemUpdates.push({
          rowIndex: item.__rowIndex,
          expectedId: itemId,
          values: {
            'Available Qty': availableQty,
            'Reserved Qty': reservedQty,
            'Short Qty': shortQty,
            'Fulfillment Type': fulfillmentType,
            'Item Status': itemStatus,
            'Manual Reserved Qty': manualLock > 0 ? manualLock : '',
          },
        });
      }
    }

    let targetStatus = ord.status;
    if (orderHasShortage) {
      targetStatus = LIFECYCLE.MATERIAL_REQUIRED;
      try {
        const shortageItems = items.filter((i) => (parseNumberOrZero(i['Short Qty'] || i['short qty']) || 0) > 0);
        const targetItems = shortageItems.length > 0 ? shortageItems : items;
        const summary = {
          totalRequired: targetItems.reduce((sum, i) => sum + (parseNumberOrZero(i['Required Qty'] || i['required qty']) || parseNumberOrZero(i['Ordered Qty'] || i['ordered qty'])), 0),
          totalAvailable: targetItems.reduce((sum, i) => sum + (parseNumberOrZero(i['Reserved Qty'] || i['reserved qty'])), 0),
          totalShort: targetItems.reduce((sum, i) => sum + (parseNumberOrZero(i['Short Qty'] || i['short qty'])), 0),
          hasShortage: true,
        };
        const mappedItems = items.map((i) => ({
          orderItemId: parseText(i['Order Item ID'] || i['order item id']),
          partNo: parseText(i['Part No'] || i['part no']),
          description: parseText(i['Description'] || i['description']),
          requiredQty: parseNumberOrZero(i['Required Qty'] || i['required qty']) || parseNumberOrZero(i['Ordered Qty'] || i['ordered qty']),
          reservedQty: parseNumberOrZero(i['Reserved Qty'] || i['reserved qty']),
          availableQty: parseNumberOrZero(i['Available Qty'] || i['available qty']),
          shortQty: parseNumberOrZero(i['Short Qty'] || i['short qty']),
        }));
        await createMaterialRequest(ord.orderId, user, { order: ord, items: mappedItems, summary });
      } catch (mrErr) {
        console.warn(`[reservation] MR sync failed for ${ord.orderId}:`, mrErr.message);
      }
    } else if (
      ord.status === LIFECYCLE.MATERIAL_REQUIRED ||
      ord.status === LIFECYCLE.PROCESSING ||
      ord.status === LIFECYCLE.WON ||
      ord.status === LIFECYCLE.MATERIAL_AVAILABLE
    ) {
      targetStatus = LIFECYCLE.PROCESSING;
    }

    if (!orderHasShortage) {
      try {
        await resolveMaterialRequestForOrder(ord.orderId, user);
      } catch (_) {}
    }

    const statusChanged = ord.status !== targetStatus;
    if (statusChanged) {
      const check = assertTransition(ord.status, targetStatus);
      if (check.ok) {
        orderUpdates.push({
          rowIndex: ord.__rowIndex,
          orderId: ord.orderId,
          oldStatus: ord.status,
          newStatus: targetStatus,
          newStage: stageForStatus(targetStatus),
        });
        if (targetStatus === LIFECYCLE.PROCESSING || targetStatus === LIFECYCLE.MATERIAL_AVAILABLE || targetStatus === LIFECYCLE.AVAILABLE) {
          movedToProcessing.push(ord.orderId);
        }
        if (targetStatus === LIFECYCLE.MATERIAL_REQUIRED) movedToMR.push(ord.orderId);
      }
    }
  }

  // 7. Write Item Updates to Order_Items Sheet
  let itemsUpdatedCount = 0;
  if (itemUpdates.length > 0) {
    const verifiedUpdates = itemUpdates.map((u) => ({
      rowIndex: u.rowIndex,
      values: u.values,
      expectedId: u.expectedId,
    }));
    const res = await updateRows(SHEET_NAMES.ORDER_ITEMS, verifiedUpdates, { expectedIdColumn: 'Order Item ID' });
    itemsUpdatedCount = res.rowsUpdated;
  }

  // 8. Write Order Updates to Orders Sheet & Sync Material Requests
  let ordersUpdatedCount = 0;
  for (const update of orderUpdates) {
    await updateRow(SHEET_NAMES.ORDERS, update.rowIndex, {
      'Order Status': update.newStatus,
      'Current Stage': update.newStage,
      'Updated By': user,
      'Updated Date': today,
    });
    ordersUpdatedCount++;

    // Sync Material Request records idempotently
    try {
      const isResolvedTarget = (
        update.newStatus === LIFECYCLE.PROCESSING ||
        update.newStatus === LIFECYCLE.MATERIAL_AVAILABLE ||
        update.newStatus === LIFECYCLE.AVAILABLE
      );
      if (isResolvedTarget || update.oldStatus === LIFECYCLE.MATERIAL_REQUIRED) {
        await resolveMaterialRequestForOrder(update.orderId, user);
      }
    } catch (mrErr) {
      console.warn(`[reservation] MR sync failed for ${update.orderId}:`, mrErr.message);
    }
  }

  if (itemsUpdatedCount > 0 || ordersUpdatedCount > 0) {
    logActivity({
      type: 'Stock Reservations Recalculated',
      user,
      message: `FIFO Stock recalculation complete: ${activeOrders.length} active order(s) checked, ${itemsUpdatedCount} item(s) updated, ${ordersUpdatedCount} order status(es) changed.`,
      meta: {
        entityType: 'Orders',
        department: 'Orders',
        movedToProcessing,
        movedToMR,
      },
    });
  }

  return {
    checkedOrders: activeOrders.length,
    itemsUpdated: itemsUpdatedCount,
    ordersUpdated: ordersUpdatedCount,
    movedToProcessing,
    movedToMR,
  };
}

/**
 * Public Mutex-wrapped Stock Reservation Recalculation Engine.
 */
export async function recalculateAllStockReservations({ forceRefresh = false, user = 'System' } = {}) {
  return stockReservationMutex.runExclusive(() =>
    _executeStockRecalculation({ forceRefresh, user })
  );
}

/**
 * Admin Manual Transfer of Reserved Stock from Source Order to Destination Order.
 * Validates availability and shortages strictly before applying transfer.
 */
export async function transferReservedStock({
  sourceOrderId,
  destOrderId,
  partNo,
  transferQty,
  reason = '',
  user = 'Admin',
}) {
  return stockReservationMutex.runExclusive(async () => {
    await ensureReservationColumns();
    const qty = Number(transferQty);

    if (!sourceOrderId || !destOrderId || !partNo || Number.isNaN(qty) || qty <= 0) {
      return { success: false, error: 'Source Order, Destination Order, Part No, and positive Transfer Quantity are required.' };
    }

    const cleanSourceId = String(sourceOrderId).trim();
    const cleanDestId = String(destOrderId).trim();
    const cleanPartNo = String(partNo).trim();
    const cleanPartKey = cleanPartNo.toLowerCase();

    if (cleanSourceId === cleanDestId) {
      return { success: false, error: 'Source Order and Destination Order must be different.' };
    }

    // Read Orders and Order Items
    const [orderRows, itemRows] = await Promise.all([
      getRows(SHEET_NAMES.ORDERS),
      getRows(SHEET_NAMES.ORDER_ITEMS),
    ]);

    const sourceOrderRow = orderRows.find((r) => parseText(r['Order ID'] || r['order id']) === cleanSourceId);
    const destOrderRow = orderRows.find((r) => parseText(r['Order ID'] || r['order id']) === cleanDestId);

    if (!sourceOrderRow) {
      return { success: false, error: `Source Order "${cleanSourceId}" not found.` };
    }
    if (!destOrderRow) {
      return { success: false, error: `Destination Order "${cleanDestId}" not found.` };
    }

    const sourceStatus = normalizeLifecycle(parseText(sourceOrderRow['Order Status'] || sourceOrderRow['order status']));
    const destStatus = normalizeLifecycle(parseText(destOrderRow['Order Status'] || destOrderRow['order status']));

    if (isStockCheckProtected(sourceStatus) && sourceStatus !== LIFECYCLE.WON && sourceStatus !== LIFECYCLE.PROCESSING && sourceStatus !== LIFECYCLE.MATERIAL_REQUIRED && sourceStatus !== LIFECYCLE.MATERIAL_AVAILABLE) {
      return { success: false, error: `Source Order is in "${sourceStatus}" state and cannot transfer reservations.` };
    }

    if (isStockCheckProtected(destStatus) && destStatus !== LIFECYCLE.WON && destStatus !== LIFECYCLE.PROCESSING && destStatus !== LIFECYCLE.MATERIAL_REQUIRED && destStatus !== LIFECYCLE.MATERIAL_AVAILABLE) {
      return { success: false, error: `Destination Order is in "${destStatus}" state and cannot receive transferred reservations.` };
    }

    // Find line items matching partNo
    const sourceItems = itemRows.filter((r) => parseText(r['Order ID'] || r['order id']) === cleanSourceId && parseText(r['Part No'] || r['part no']).trim().toLowerCase() === cleanPartKey);
    const destItems = itemRows.filter((r) => parseText(r['Order ID'] || r['order id']) === cleanDestId && parseText(r['Part No'] || r['part no']).trim().toLowerCase() === cleanPartKey);

    if (sourceItems.length === 0) {
      return { success: false, error: `Source Order "${cleanSourceId}" does not contain Part No "${cleanPartNo}".` };
    }
    if (destItems.length === 0) {
      return { success: false, error: `Destination Order "${cleanDestId}" does not contain Part No "${cleanPartNo}".` };
    }

    const sourceItem = sourceItems[0];
    const destItem = destItems[0];

    const sourceReserved = parseNumberOrZero(sourceItem['Reserved Qty'] || sourceItem['reserved qty']);
    const destShortage = parseNumberOrZero(destItem['Short Qty'] || destItem['short qty']);
    const sourceManual = parseNumberOrZero(sourceItem['Manual Reserved Qty'] || sourceItem['manual reserved qty']);
    const destManual = parseNumberOrZero(destItem['Manual Reserved Qty'] || destItem['manual reserved qty']);

    if (sourceReserved < qty) {
      return {
        success: false,
        error: `Source Order has only ${sourceReserved} unit(s) reserved for ${cleanPartNo}. Cannot transfer ${qty}.`,
      };
    }

    if (destShortage <= 0) {
      return {
        success: false,
        error: `Destination Order has no shortage for ${cleanPartNo}. Transfer is not required.`,
      };
    }

    if (qty > destShortage) {
      return {
        success: false,
        error: `Transfer quantity (${qty}) exceeds Destination Order's shortage (${destShortage}) for ${cleanPartNo}. Maximum allowed transfer is ${destShortage}.`,
      };
    }

    // Perform manual transfer adjustments
    const newSourceReserved = sourceReserved - qty;
    const newSourceShort = parseNumberOrZero(sourceItem['Short Qty'] || sourceItem['short qty']) + qty;
    const newSourceManual = Math.max(0, sourceManual - qty);

    const newDestReserved = parseNumberOrZero(destItem['Reserved Qty'] || destItem['reserved qty']) + qty;
    const newDestShort = destShortage - qty;
    const newDestManual = destManual + qty;

    const sourceItemId = parseText(sourceItem['Order Item ID'] || sourceItem['order item id']);
    const destItemId = parseText(destItem['Order Item ID'] || destItem['order item id']);

    // Update Source Item in sheet
    await updateRow(SHEET_NAMES.ORDER_ITEMS, sourceItem.__rowIndex, {
      'Reserved Qty': newSourceReserved,
      'Short Qty': newSourceShort,
      'Fulfillment Type': newSourceReserved > 0 ? 'Partial Stock' : 'Material Required',
      'Item Status': newSourceReserved > 0 ? 'Material Required' : 'Material Required',
      'Manual Reserved Qty': newSourceManual > 0 ? newSourceManual : '',
    }, { expectedIdColumn: 'Order Item ID', expectedIdValue: sourceItemId });

    // Update Destination Item in sheet
    await updateRow(SHEET_NAMES.ORDER_ITEMS, destItem.__rowIndex, {
      'Reserved Qty': newDestReserved,
      'Short Qty': newDestShort,
      'Fulfillment Type': newDestShort === 0 ? 'Full Stock' : 'Partial Stock',
      'Item Status': newDestShort === 0 ? 'Ready' : 'Material Required',
      'Manual Reserved Qty': newDestManual > 0 ? newDestManual : '',
    }, { expectedIdColumn: 'Order Item ID', expectedIdValue: destItemId });

    // Log Activity
    logActivity({
      type: 'Reservation Transferred',
      user,
      message: `Admin ${user} transferred ${qty} unit(s) of ${cleanPartNo} from Order ${cleanSourceId} (Reserved: ${sourceReserved} -> ${newSourceReserved}) to Order ${cleanDestId} (Shortage: ${destShortage} -> ${newDestShort}). Reason: ${reason || 'N/A'}`,
      meta: {
        entityType: 'Orders',
        department: 'Orders',
        sourceOrderId: cleanSourceId,
        destOrderId: cleanDestId,
        partNo: cleanPartNo,
        transferQty: qty,
        reason,
      },
    });

    // Run un-mutexed internal stock recalculation to update Order statuses without deadlock
    await _executeStockRecalculation({ forceRefresh: true, user });

    return {
      success: true,
      message: `Successfully transferred ${qty} unit(s) of ${cleanPartNo} from ${cleanSourceId} to ${cleanDestId}.`,
      sourceOrderId: cleanSourceId,
      destOrderId: cleanDestId,
      transferQty: qty,
      partNo: cleanPartNo,
    };
  });
}
