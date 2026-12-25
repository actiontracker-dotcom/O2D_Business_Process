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
  const tStart = performance.now();
  await ensureReservationColumns();
  const today = todaySheetDate();

  // 1 & 2. Load physical inventory, Orders, Order Items, and Material Requests concurrently in parallel
  const [{ records: inventoryRecords }, orderHeaderRead, itemHeaderRead, mrHeaderRead] = await Promise.all([
    loadInventory({ forceRefresh }),
    readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true }),
    readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true }),
    readSheet(SHEET_NAMES.MATERIAL_REQUESTS, { forceRefresh: true }).catch(() => ({ dataRows: [], headerIndex: [] })),
  ]);
  const tReads = performance.now();

  const existingMRsMap = new Map();
  const mrProcurementMap = new Map();
  if (mrHeaderRead && mrHeaderRead.dataRows) {
    for (let idx = 0; idx < mrHeaderRead.dataRows.length; idx++) {
      const r = mrHeaderRead.dataRows[idx];
      const rowObj = {};
      mrHeaderRead.headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
        if (original) rowObj[original] = r[colIndex];
        if (baseNormalized) rowObj[baseNormalized] = r[colIndex];
      });
      const oid = parseText(rowObj['Order ID'] || rowObj['order id']);
      const mrId = parseText(rowObj['Material Request ID'] || rowObj['material request id']);
      const status = parseText(rowObj['Status'] || rowObj['status']).toLowerCase();
      if (oid && mrId) {
        existingMRsMap.set(oid, { mrId, rowIndex: idx, status });
        if (status !== 'cancelled') {
          const arrangingFrom = parseText(rowObj['Arranging From'] || rowObj['arranging from']);
          const poNumber = parseText(rowObj['Arrangement Order Number'] || rowObj['arrangement order number']);
          const poDate = parseText(rowObj['Arrangement Order Date'] || rowObj['arrangement order date']);
          const trackingId = parseText(rowObj['Tracking ID'] || rowObj['tracking id']);
          const itemArrangementDataRaw = parseText(rowObj['Item Arrangement Data'] || rowObj['item arrangement data']);

          let itemArrangementData = {};
          try {
            if (itemArrangementDataRaw) itemArrangementData = JSON.parse(itemArrangementDataRaw);
          } catch (_) {}

          const hasProcurementDetails = Boolean(
            poNumber !== '' ||
            arrangingFrom !== '' ||
            poDate !== '' ||
            trackingId !== '' ||
            Object.values(itemArrangementData).some((a) => parseNumberOrZero(a?.arrangedQty) > 0 || a?.arranged === true)
          );

          if (!mrProcurementMap.has(oid)) mrProcurementMap.set(oid, []);
          mrProcurementMap.get(oid).push({
            mrId,
            status,
            arrangingFrom,
            poNumber,
            hasProcurementDetails,
            itemArrangementData,
          });
        }
      }
    }
  }

  const physicalStockMap = new Map();
  for (const record of inventoryRecords) {
    if (record.hasPartNo) {
      const key = record.partNo.trim().toLowerCase();
      if (!physicalStockMap.has(key)) {
        physicalStockMap.set(key, parseNumberOrZero(record.calc.totalQty));
      }
    }
  }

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
  const orderItemsCountMap = {};
  for (const irow of itemRows) {
    const oid = parseText(irow['Order ID'] || irow['order id']);
    if (!oid) continue;
    if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
    itemsByOrder.get(oid).push(irow);
    orderItemsCountMap[oid] = (orderItemsCountMap[oid] || 0) + 1;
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
  const orderStatusesMap = {};
  const orderStagesMap = {};
  const orderShortagesMap = new Map();
  const mrSyncQueue = [];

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

      const existingStatus = parseText(item['Item Status'] || item['item status']);
      const existingOtcStatus = parseText(item['Order to Company Status'] || item['order to company status']);

      const linkedMrs = mrProcurementMap.get(ord.orderId) || [];
      const isItemCoveredByProcurement = linkedMrs.some((mr) => {
        if (!mr.hasProcurementDetails) return false;
        const itemKey = itemId || partNo;
        const arr = mr.itemArrangementData[itemKey] || mr.itemArrangementData[partNo];
        if (arr) {
          return parseNumberOrZero(arr.arrangedQty) > 0 || arr.arranged === true;
        }
        return true;
      });

      const isOrderToCompanyItem =
        existingStatus === 'Order to Company' ||
        existingOtcStatus === 'Order to Company' ||
        isItemCoveredByProcurement;

      let fulfillmentType = '';
      let itemStatus = '';
      let otcStatus = existingOtcStatus;

      if (shortQty === 0) {
        fulfillmentType = 'Full Stock';
        itemStatus = 'Ready';
        otcStatus = '';
      } else if (isOrderToCompanyItem) {
        fulfillmentType = reservedQty > 0 ? 'Partial Stock' : 'Material Required';
        itemStatus = 'Order to Company';
        otcStatus = 'Order to Company';
        orderHasShortage = true;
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
      const existingManual = parseNumberOrZero(item['Manual Reserved Qty'] || item['manual reserved qty']);

      const changed =
        existingReserved !== reservedQty ||
        existingShort !== shortQty ||
        existingFulfillment !== fulfillmentType ||
        existingStatus !== itemStatus ||
        existingOtcStatus !== otcStatus ||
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
            'Order to Company Status': otcStatus,
            'Manual Reserved Qty': manualLock > 0 ? manualLock : '',
          },
        });
      }
    }

    orderShortagesMap.set(ord.orderId, orderHasShortage);

    let targetStatus = ord.status;
    if (orderHasShortage) {
      const linkedMrs = mrProcurementMap.get(ord.orderId) || [];
      const hasProcurementOnOrder = linkedMrs.some((mr) => mr.hasProcurementDetails);

      if (hasProcurementOnOrder) {
        targetStatus = 'Order to Company';
      } else {
        targetStatus = LIFECYCLE.MATERIAL_REQUIRED;
        mrSyncQueue.push({ type: 'create', order: ord, items });
      }
    } else if (
      ord.status === LIFECYCLE.MATERIAL_REQUIRED ||
      ord.status === 'Order to Company' ||
      ord.status === LIFECYCLE.PROCESSING ||
      ord.status === LIFECYCLE.WON ||
      ord.status === LIFECYCLE.MATERIAL_AVAILABLE
    ) {
      targetStatus = LIFECYCLE.PROCESSING;
      if (ord.status === LIFECYCLE.MATERIAL_REQUIRED || ord.status === 'Order to Company') {
        mrSyncQueue.push({ type: 'resolve', orderId: ord.orderId });
      }
    }

    orderStatusesMap[ord.orderId] = targetStatus;
    orderStagesMap[ord.orderId] = stageForStatus(targetStatus);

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
  const tFifo = performance.now();

  // 7. Write Item Updates to Order_Items Sheet in a single batch
  let itemsUpdatedCount = 0;
  if (itemUpdates.length > 0) {
    const itemUpdatesMap = new Map();
    for (const u of itemUpdates) {
      itemUpdatesMap.set(u.rowIndex, {
        rowIndex: u.rowIndex,
        values: u.values,
        expectedId: u.expectedId,
      });
    }
    const verifiedUpdates = Array.from(itemUpdatesMap.values());
    const res = await updateRows(SHEET_NAMES.ORDER_ITEMS, verifiedUpdates, { expectedIdColumn: 'Order Item ID' });
    itemsUpdatedCount = res.rowsUpdated;
  }
  const tItemWrites = performance.now();

  // 8. Write Order Updates to Orders Sheet in a single batch
  let ordersUpdatedCount = 0;
  if (orderUpdates.length > 0) {
    const orderUpdatesMap = new Map();
    for (const u of orderUpdates) {
      orderUpdatesMap.set(u.rowIndex, {
        rowIndex: u.rowIndex,
        expectedId: u.orderId,
        values: {
          'Order Status': u.newStatus,
          'Current Stage': u.newStage,
          'Updated By': user,
          'Updated Date': today,
        },
      });
    }
    const verifiedOrderUpdates = Array.from(orderUpdatesMap.values());
    const res = await updateRows(SHEET_NAMES.ORDERS, verifiedOrderUpdates, { expectedIdColumn: 'Order ID' });
    ordersUpdatedCount = res.rowsUpdated;
  }
  const tOrderWrites = performance.now();

  // 9. Batched MR Sync: collect all MR appends and updates in memory, then execute in batch
  const mrRowsToAppend = [];
  const mrUpdatesBatchMap = new Map();
  const existingMRIds = [];
  if (mrHeaderRead && mrHeaderRead.dataRows) {
    for (const r of mrHeaderRead.dataRows) {
      const rowObj = {};
      mrHeaderRead.headerIndex.forEach(({ colIndex, original }) => {
        if (original) rowObj[original] = r[colIndex];
      });
      const mrId = parseText(rowObj['Material Request ID']);
      if (mrId) existingMRIds.push(mrId);
    }
  }

  const generatedMRIds = [...existingMRIds];

  for (const item of mrSyncQueue) {
    try {
      if (item.type === 'create') {
        const shortageItems = item.items.filter((i) => (parseNumberOrZero(i['Short Qty'] || i['short qty']) || 0) > 0);
        const targetItems = shortageItems.length > 0 ? shortageItems : item.items;
        const totalRequired = targetItems.reduce((sum, i) => sum + (parseNumberOrZero(i['Required Qty'] || i['required qty']) || parseNumberOrZero(i['Ordered Qty'] || i['ordered qty'])), 0);
        const totalAvailable = targetItems.reduce((sum, i) => sum + (parseNumberOrZero(i['Reserved Qty'] || i['reserved qty'])), 0);
        const totalShort = targetItems.reduce((sum, i) => sum + (parseNumberOrZero(i['Short Qty'] || i['short qty'])), 0);
        const partNoStr = shortageItems.map((i) => parseText(i['Part No'] || i['part no'])).filter(Boolean).join(', ');
        const descriptionStr = shortageItems.map((i) => parseText(i['Description'] || i['description']) || parseText(i['Part No'] || i['part no'])).filter(Boolean).join(', ');

        const existingMR = existingMRsMap.get(item.order.orderId);
        if (existingMR && existingMR.status !== 'completed' && existingMR.status !== 'cancelled') {
          mrUpdatesBatchMap.set(existingMR.rowIndex, {
            rowIndex: existingMR.rowIndex,
            expectedId: existingMR.mrId,
            values: {
              'Required Qty': totalRequired,
              'Available Qty': totalAvailable,
              'Short Qty': totalShort,
              'Part No': partNoStr,
              'Description': descriptionStr,
            },
          });
        } else {
          const mrId = await generateId(SHEET_NAMES.MATERIAL_REQUESTS, generatedMRIds);
          generatedMRIds.push(mrId);

          mrRowsToAppend.push({
            'Material Request ID': mrId,
            'Order ID': item.order.orderId,
            'Order Item ID': '',
            'Part No': partNoStr,
            'Description': descriptionStr,
            'Required Qty': totalRequired,
            'Available Qty': totalAvailable,
            'Short Qty': totalShort,
            'Required By Date': normalizeExcelDate(item.order.expectedDeliveryDate) || parseText(item.order.expectedDeliveryDate) || '',
            'Request Date': today,
            'Requested By': user,
            'Department': item.order.division || 'Orders',
            'Request Type': 'Purchase',
            'Priority': item.order.priority || 'Normal',
            'Admin Status': 'Pending',
            'Admin Remark': '',
            'Approval Date': '',
            'Status': 'Pending',
            'Arranging From': '',
            'Arrangement Order Number': '',
            'Arrangement Order Date': '',
            'Delivery Under': '',
            'Tracking ID': '',
            'Estimated Time Arrival': '',
            'Details Completed': 'No',
            'Item Arrangement Data': '{}',
          });
        }
      } else if (item.type === 'resolve') {
        const existingMR = existingMRsMap.get(item.orderId);
        if (existingMR && existingMR.status !== 'completed' && existingMR.status !== 'cancelled') {
          mrUpdatesBatchMap.set(existingMR.rowIndex, {
            rowIndex: existingMR.rowIndex,
            expectedId: existingMR.mrId,
            values: {
              'Status': 'Completed',
              'Short Qty': 0,
              'Admin Remark': 'Auto-resolved: all required materials are now available in inventory.',
              'Details Completed': 'Yes',
              'Completed Date': today,
              'Completed By': user,
            },
          });
        }
      }
    } catch (mrErr) {
      console.warn(`[reservation] MR prep error for ${item.orderId}:`, mrErr.message);
    }
  }

  const mrUpdatesBatch = Array.from(mrUpdatesBatchMap.values());
  if (mrUpdatesBatch.length > 0) {
    try {
      await updateRows(SHEET_NAMES.MATERIAL_REQUESTS, mrUpdatesBatch, { expectedIdColumn: 'Material Request ID' });
    } catch (err) {
      console.warn('[reservation] Batch MR updates failed:', err.message);
    }
  }

  if (mrRowsToAppend.length > 0) {
    try {
      await appendRows(SHEET_NAMES.MATERIAL_REQUESTS, mrRowsToAppend);
    } catch (err) {
      console.warn('[reservation] Batch MR appends failed:', err.message);
    }
  }
  const tEnd = performance.now();

  const totalMs = (tEnd - tStart).toFixed(1);
  const readsMs = (tReads - tStart).toFixed(1);
  const fifoMs = (tFifo - tReads).toFixed(1);
  const itemWriteMs = (tItemWrites - tFifo).toFixed(1);
  const orderWriteMs = (tOrderWrites - tItemWrites).toFixed(1);
  const mrSyncMs = (tEnd - tOrderWrites).toFixed(1);

  console.log(`[StockRecalc Metrics] Total: ${totalMs}ms | Reads(Parallel): ${readsMs}ms | FIFO: ${fifoMs}ms | ItemWrites: ${itemWriteMs}ms | OrderWrites: ${orderWriteMs}ms | MRSync: ${mrSyncMs}ms`);

  if (itemsUpdatedCount > 0 || ordersUpdatedCount > 0) {
    logActivity({
      type: 'Stock Reservations Recalculated',
      user,
      message: `FIFO Stock recalculation complete: ${activeOrders.length} active order(s) checked in ${totalMs}ms, ${itemsUpdatedCount} item(s) updated, ${ordersUpdatedCount} order status(es) changed.`,
      meta: {
        entityType: 'Orders',
        department: 'Orders',
        movedToProcessing,
        movedToMR,
        timingMs: { totalMs, readsMs, fifoMs, itemWriteMs, orderWriteMs, mrSyncMs },
      },
    });
  }

  return {
    checkedOrders: activeOrders.length,
    itemsUpdated: itemsUpdatedCount,
    ordersUpdated: ordersUpdatedCount,
    movedToProcessing,
    movedToMR,
    orderStatusesMap,
    orderStagesMap,
    orderShortagesMap,
    orderItemsCountMap,
    timingMs: { totalMs, readsMs, fifoMs, itemWriteMs, orderWriteMs, mrSyncMs },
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
