import { getRows, readSheet, updateRow, updateRows, appendRows, ensureColumns, invalidateAllSheetsCache } from '../googleSheets/googleSheetsService.js';
import { SHEET_NAMES } from '../googleSheets/sheetConfig.js';
import { parseNumberOrZero, parseText, normalizeExcelDate } from '../googleSheets/sheetHelpers.js';
import { generateId } from '../ids.js';
import { logActivity } from '../activityLog.js';
import { loadInventory, invalidateCache as invalidateInventoryCache } from '../inventory/inventoryService.js';
import { LIFECYCLE, normalizeLifecycle, isStockCheckProtected, stageForStatus, assertTransition } from './orderLifecycle.js';
import { stockReservationMutex } from '../utils/mutex.js';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Tracks the latest known physical inventory quantities per Part No. (lowercase key)
// so each reconciliation pass can detect changed part numbers and deltas.
let lastInventorySnapshot = null;
// Prevents overlapping reconciliation jobs by coalescing concurrent callers.
let activeReconciliationPromise = null;

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

/**
 * Ensures additive columns used by stock reservation & reconciliation exist.
 */
export async function ensureReservationColumns() {
  await Promise.all([
    ensureColumns(SHEET_NAMES.ORDER_ITEMS, ['Manual Reserved Qty', 'Order to Company Status', 'Order to Company Date']),
    ensureColumns(SHEET_NAMES.ORDERS, ['Previous Status', 'Reconciled At', 'Reconciled By']),
    ensureColumns(SHEET_NAMES.MATERIAL_REQUESTS, ['Item Availability Data']),
  ]);
}

/**
 * Parse an Order Date / Created Date into a comparable value for FIFO sorting.
 * Format can be DD-MM-YYYY, YYYY-MM-DD, or Excel serial.
 */
function parseDateForSort(dateStr, fallbackId = '') {
  if (!dateStr) return `9999-99-99_${fallbackId}`;
  const normalized = normalizeExcelDate(dateStr);
  if (normalized) return `${normalized}_${fallbackId}`;
  const s = String(dateStr).trim();
  if (!s) return `9999-99-99_${fallbackId}`;

  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return `${s.slice(0, 10)}_${fallbackId}`;
  }

  if (/^\d{1,2}-\d{1,2}-\d{4}/.test(s)) {
    const parts = s.split('-');
    const day = parts[0].padStart(2, '0');
    const month = parts[1].padStart(2, '0');
    const year = parts[2].slice(0, 4);
    return `${year}-${month}-${day}_${fallbackId}`;
  }

  return `${s}_${fallbackId}`;
}

function parseJsonSafe(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(String(raw));
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function parsePartList(partNoField) {
  return new Set(
    String(partNoField || '')
      .split(',')
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Pure FIFO + Material Request + Order reconciliation planner.
 * Computes exact per-item FIFO allocations, MR availability updates (without
 * overwriting procurement fields), and Order status transitions.
 */
export function computeStockReconciliationPlan({
  inventoryRecords = [],
  orderRows = [],
  itemRows = [],
  mrRows = [],
  previousSnapshot = null,
  today = todaySheetDate(),
  nowIso = new Date().toISOString(),
  user = 'System',
} = {}) {
  const physicalStockMap = new Map();
  const displayPartMap = new Map();

const normalizePartKey = (p) => String(p || '').replace(/\s+/g, '').toLowerCase();

  for (const record of inventoryRecords) {
    if (record.hasPartNo) {
      const key = normalizePartKey(record.partNo);
      if (!physicalStockMap.has(key)) {
        physicalStockMap.set(key, Math.max(0, parseNumberOrZero(record.calc?.totalQty)));
        displayPartMap.set(key, String(record.partNo).trim());
      }
    }
  }

  const isRecoveryRun = !(previousSnapshot instanceof Map);
  const changedParts = [];
  if (previousSnapshot instanceof Map) {
    const allKeys = new Set([...previousSnapshot.keys(), ...physicalStockMap.keys()]);
    for (const key of allKeys) {
      const prevQty = previousSnapshot.get(key) ?? 0;
      const newQty = physicalStockMap.get(key) ?? 0;
      if (prevQty !== newQty) {
        changedParts.push({
          partNo: displayPartMap.get(key) || key,
          previousQty: prevQty,
          newQty,
          delta: newQty - prevQty,
        });
      }
    }
  }

  // Group Material Requests by Order ID
  const mrsByOrder = new Map();
  const existingMRIds = [];
  for (let idx = 0; idx < mrRows.length; idx++) {
    const r = mrRows[idx];
    const oid = parseText(r['Order ID'] || r['order id']);
    const mrId = parseText(r['Material Request ID'] || r['material request id']);
    const status = parseText(r['Status'] || r['status']);
    const statusLower = status.toLowerCase();
    if (mrId) existingMRIds.push(mrId);
    if (!oid || !mrId) continue;
    if (statusLower === 'cancelled' || statusLower === 'completed') continue;

    if (!mrsByOrder.has(oid)) mrsByOrder.set(oid, []);
    mrsByOrder.get(oid).push({
      row: r,
      rowIndex: r.__rowIndex !== undefined ? r.__rowIndex : idx,
      mrId,
      orderId: oid,
      orderItemId: parseText(r['Order Item ID'] || r['order item id']),
      partNoRaw: parseText(r['Part No'] || r['part no']),
      status,
      statusLower,
      requiredQty: parseNumberOrZero(r['Required Qty'] || r['required qty']),
      availableQty: parseNumberOrZero(r['Available Qty'] || r['available qty']),
      shortQty: parseNumberOrZero(r['Short Qty'] || r['short qty']),
      itemAvailabilityDataRaw: parseText(r['Item Availability Data'] || r['item availability data']),
    });
  }

  // Map items by Order ID
  const itemsByOrder = new Map();
  const orderItemsCountMap = {};
  for (let idx = 0; idx < itemRows.length; idx++) {
    const irow = itemRows[idx];
    const oid = parseText(irow['Order ID'] || irow['order id']);
    if (!oid) continue;
    const itemWithIdx = irow.__rowIndex !== undefined ? irow : { ...irow, __rowIndex: idx };
    if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
    itemsByOrder.get(oid).push(itemWithIdx);
    orderItemsCountMap[oid] = (orderItemsCountMap[oid] || 0) + 1;
  }

  // Separate Active Orders vs Terminal Orders
  const activeOrders = [];
  for (let idx = 0; idx < orderRows.length; idx++) {
    const orow = orderRows[idx];
    const oid = parseText(orow['Order ID'] || orow['order id']);
    if (!oid) continue;
    const status = normalizeLifecycle(parseText(orow['Order Status'] || orow['order status']));
    if (status === LIFECYCLE.DELIVERED || status === LIFECYCLE.CANCELLED || status === LIFECYCLE.CLOSED) {
      continue;
    }
    activeOrders.push({
      ...orow,
      __rowIndex: orow.__rowIndex !== undefined ? orow.__rowIndex : idx,
      orderId: oid,
      status,
      dateSortKey: parseDateForSort(orow['Order Date'] || orow['Created Date'], oid),
    });
  }

  // FIFO sort: Oldest Date first, tie-breaker Order ID
  activeOrders.sort((a, b) => a.dateSortKey.localeCompare(b.dateSortKey));

  const remainingStockMap = new Map(physicalStockMap);

  // Pass 1: Deduct committed stock for post-invoice protected orders
  for (const ord of activeOrders) {
    if (isStockCheckProtected(ord.status) && ord.status !== LIFECYCLE.WON && !ord['Fulfillment Mode']) {
      const items = itemsByOrder.get(ord.orderId) || [];
      for (const item of items) {
        const partNo = parseText(item['Part No'] || item['part no']);
        const partNoKey = normalizePartKey(partNo);
        if (!partNoKey) continue;
        const reqQty = parseNumberOrZero(item['Required Qty'] || item['required qty']) || parseNumberOrZero(item['Ordered Qty'] || item['ordered qty']);
        const resQty = parseNumberOrZero(item['Reserved Qty'] || item['reserved qty']);
        const currentUnreserved = remainingStockMap.get(partNoKey) || 0;
        remainingStockMap.set(partNoKey, Math.max(0, currentUnreserved - Math.max(0, resQty - parseNumberOrZero(item['Dispatched Qty']))));
      }
    }
  }

  // Pass 2: Honor persistent Manual Reservation Overrides
  const preInvoiceOrders = activeOrders.filter((ord) => !!ord['Fulfillment Mode'] || !isStockCheckProtected(ord.status) || ord.status === LIFECYCLE.WON || (itemsByOrder.get(ord.orderId) || []).some(i => parseNumberOrZero(i['Ordered Qty'] || i['ordered qty']) > parseNumberOrZero(i['Dispatched Qty'] || i['dispatched qty'])));
  const committedAllocations = new Map();
  for (const ord of preInvoiceOrders.filter(o => o['Fulfillment Mode'])) {
    for (const item of itemsByOrder.get(ord.orderId) || []) {
      const part = normalizePartKey(item['Part No']);
      const committed = Math.max(0, parseNumberOrZero(item['Invoiced Qty']) - parseNumberOrZero(item['Dispatched Qty']));
      const available = remainingStockMap.get(part) || 0;
      if (committed > available) throw new Error(`Committed stock shortage for ${item['Order Item ID']}; reconcile inventory before allocation.`);
      committedAllocations.set(item['Order Item ID'], committed);
      remainingStockMap.set(part, available - committed);
    }
  }
  const manualAllocations = new Map();

  for (const ord of preInvoiceOrders) {
    const items = itemsByOrder.get(ord.orderId) || [];
    for (const item of items) {
      const itemId = parseText(item['Order Item ID'] || item['order item id']);
      const partNoKey = normalizePartKey(item['Part No'] || item['part no']);
      const manualQty = parseNumberOrZero(item['Manual Reserved Qty'] || item['manual reserved qty']);
      if (itemId && partNoKey && manualQty > 0) {
        const reqQty = ord['Fulfillment Mode'] ? Math.max(0, parseNumberOrZero(item['Ordered Qty']) - parseNumberOrZero(item['Dispatched Qty']) - (committedAllocations.get(itemId) || 0)) : parseNumberOrZero(item['Required Qty'] || item['required qty']) || parseNumberOrZero(item['Ordered Qty'] || item['ordered qty']);
        const currentUnreserved = remainingStockMap.get(partNoKey) || 0;
        const lockQty = Math.min(reqQty, Math.min(manualQty, currentUnreserved));
        manualAllocations.set(itemId, lockQty);
        remainingStockMap.set(partNoKey, Math.max(0, currentUnreserved - lockQty));
      }
    }
  }

  // Pass 3: FIFO Stock Allocation across pre-invoice orders
  const itemUpdates = [];
  const orderUpdates = [];
  const mrUpdatesBatch = [];
  const mrRowsToCreate = [];
  const movedToAvailable = [];
  const movedToProcessing = [];
  const movedToMR = [];
  const orderStatusesMap = {};
  const orderStagesMap = {};
  const orderShortagesMap = new Map();
  const mrUpdatedIds = [];

  for (const ord of preInvoiceOrders) {
    const items = itemsByOrder.get(ord.orderId) || [];
    let orderHasShortage = false;
    const evaluatedItems = [];

    for (const item of items) {
      const itemId = parseText(item['Order Item ID'] || item['order item id']);
      const partNoOriginal = parseText(item['Part No'] || item['part no']);
      const partNoKey = normalizePartKey(partNoOriginal);
      const description = parseText(item['Description'] || item['description']);
      const requiredQty = ord['Fulfillment Mode'] ? Math.max(0, parseNumberOrZero(item['Ordered Qty']) - parseNumberOrZero(item['Dispatched Qty'])) : parseNumberOrZero(item['Required Qty'] || item['required qty']) || parseNumberOrZero(item['Ordered Qty'] || item['ordered qty']);

      const manualLock = (manualAllocations.get(itemId) || 0) + (committedAllocations.get(itemId) || 0);
      const currentUnreserved = partNoKey ? (remainingStockMap.get(partNoKey) || 0) : 0;

      const neededBeyondManual = Math.max(requiredQty - manualLock, 0);
      const fifoAllocated = Math.min(neededBeyondManual, currentUnreserved);

      const reservedQty = manualLock + fifoAllocated;
      const shortQty = Math.max(requiredQty - reservedQty, 0);

      if (partNoKey) {
        remainingStockMap.set(partNoKey, Math.max(0, currentUnreserved - fifoAllocated));
      }

      const existingStatus = parseText(item['Item Status'] || item['item status']);
      const existingOtcStatus = parseText(item['Order to Company Status'] || item['order to company status']);

      const arrangement = (mrsByOrder.get(ord.orderId) || []).map(mr => parseJsonSafe(mr.row['Item Arrangement Data'])[itemId]).filter(Boolean);
      const arrangedQty = Math.min(shortQty, Math.max(0, ...arrangement.map(a => parseNumberOrZero(a.arrangedQty))));
      const isOrderToCompanyItem = shortQty > 0 && arrangedQty > 0 && (arrangedQty >= shortQty || existingStatus === 'Order to Company' || existingOtcStatus === 'Order to Company');

      let fulfillmentType = '';
      let itemStatus = '';
      let otcStatus = isOrderToCompanyItem ? 'Order to Company' : (arrangedQty > 0 ? 'Partially Arranged' : '');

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

      const availableQty = reservedQty;

      evaluatedItems.push({
        itemId,
        partNo: partNoOriginal,
        partNoKey,
        description,
        requiredQty,
        availableQty,
        reservedQty,
        shortQty,
        fulfillmentType,
        itemStatus,
        arrangedQty,
        unarrangedQty: shortQty - arrangedQty,
      });

      const existingAvailable = parseNumberOrZero(item['Available Qty'] || item['available qty']);
      const existingReserved = parseNumberOrZero(item['Reserved Qty'] || item['reserved qty']);
      const existingShort = parseNumberOrZero(item['Short Qty'] || item['short qty']);
      const existingFulfillment = parseText(item['Fulfillment Type'] || item['fulfillment type']);
      const existingManual = parseNumberOrZero(item['Manual Reserved Qty'] || item['manual reserved qty']);

      const changed =
        existingAvailable !== availableQty ||
        existingReserved !== reservedQty ||
        existingShort !== shortQty ||
        existingFulfillment !== fulfillmentType ||
        existingStatus !== itemStatus ||
        existingOtcStatus !== otcStatus ||
        existingManual !== (manualAllocations.get(itemId) || 0);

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
            'Manual Reserved Qty': manualAllocations.get(itemId) || '',
          },
        });
      }
    }

    orderShortagesMap.set(ord.orderId, orderHasShortage);
    const allItemsAllocated = items.length > 0 && !orderHasShortage;

    let targetStatus = ord.status;
    if (ord.status === LIFECYCLE.ORDER_TO_COMPANY) {
      // Transition Order to Company -> Available ONLY when EVERY required item is fully allocated.
      targetStatus = allItemsAllocated ? LIFECYCLE.AVAILABLE : LIFECYCLE.ORDER_TO_COMPANY;
    } else if (ord.status === LIFECYCLE.MATERIAL_REQUIRED) {
      // Transition Material Required -> Available when EVERY required item is fully allocated.
      targetStatus = allItemsAllocated ? LIFECYCLE.AVAILABLE : LIFECYCLE.MATERIAL_REQUIRED;
    } else if (ord.status === LIFECYCLE.AVAILABLE || ord.status === LIFECYCLE.MATERIAL_AVAILABLE) {
      targetStatus = orderHasShortage ? LIFECYCLE.MATERIAL_REQUIRED : ord.status;
    } else if (ord.status === LIFECYCLE.WON) {
      targetStatus = orderHasShortage ? LIFECYCLE.MATERIAL_REQUIRED : LIFECYCLE.AVAILABLE;
    } else if (ord.status === LIFECYCLE.PROCESSING) {
      // Preserve existing Processing orders when full stock exists; move to Material Required if short.
      targetStatus = orderHasShortage ? LIFECYCLE.MATERIAL_REQUIRED : LIFECYCLE.PROCESSING;
    }

    orderStatusesMap[ord.orderId] = targetStatus;
    orderStagesMap[ord.orderId] = stageForStatus(targetStatus);

    if (ord.status !== targetStatus) {
      const check = assertTransition(ord.status, targetStatus);
      if (check.ok) {
        orderUpdates.push({
          rowIndex: ord.__rowIndex,
          orderId: ord.orderId,
          oldStatus: ord.status,
          newStatus: targetStatus,
          newStage: stageForStatus(targetStatus),
          values: {
            'Order Status': targetStatus,
            'Current Stage': stageForStatus(targetStatus),
            'Previous Status': ord.status,
            'Reconciled At': nowIso,
            'Reconciled By': user,
            'Updated By': user,
            'Updated Date': today,
          },
        });
        if (targetStatus === LIFECYCLE.AVAILABLE || targetStatus === LIFECYCLE.MATERIAL_AVAILABLE) {
          movedToAvailable.push(ord.orderId);
        }
        if (targetStatus === LIFECYCLE.PROCESSING) {
          movedToProcessing.push(ord.orderId);
        }
        if (targetStatus === LIFECYCLE.MATERIAL_REQUIRED) {
          movedToMR.push(ord.orderId);
        }
      }
    }

    // Reconcile Material Requests linked to this Order (preserving all procurement fields)
    const linkedMRs = mrsByOrder.get(ord.orderId) || [];
    if (linkedMRs.length > 0) {
      for (const mr of linkedMRs) {
        const prevAvailMap = parseJsonSafe(mr.itemAvailabilityDataRaw);
        const mrPartKeys = parsePartList(mr.partNoRaw);
        for (const k of Object.keys(prevAvailMap)) {
          const p = parseText(prevAvailMap[k]?.partNo).trim().toLowerCase();
          if (p) mrPartKeys.add(p);
        }

        let matchedItems = [];
        if (mr.orderItemId) {
          matchedItems = evaluatedItems.filter((ei) => ei.itemId === mr.orderItemId);
        } else if (mrPartKeys.size > 0) {
          matchedItems = evaluatedItems.filter((ei) => ei.partNoKey && mrPartKeys.has(ei.partNoKey));
        }

        if (matchedItems.length === 0) {
          const shortOnes = evaluatedItems.filter((ei) => ei.shortQty > 0);
          matchedItems = shortOnes.length > 0 ? shortOnes : evaluatedItems;
        }

        if (matchedItems.length === 0) continue;

        const nextAvailabilityMap = {};
        let mrRequired = 0;
        let mrAllocatedAvailable = 0;
        let mrShort = 0;
        let availableItemCount = 0;
        let partialItemCount = 0;

        for (const mi of matchedItems) {
          const itemAvailStatus = mi.shortQty === 0
            ? 'Available'
            : (mi.reservedQty > 0 ? 'Partially Available' : 'Pending');

          if (itemAvailStatus === 'Available') availableItemCount++;
          else if (itemAvailStatus === 'Partially Available') partialItemCount++;

          mrRequired += mi.requiredQty;
          mrAllocatedAvailable += mi.reservedQty;
          mrShort += mi.shortQty;

          const key = mi.itemId || mi.partNo;
          nextAvailabilityMap[key] = {
            partNo: mi.partNo,
            requiredQty: mi.requiredQty,
            availableQty: mi.reservedQty,
            shortQty: mi.shortQty,
            ...(ord['Fulfillment Mode'] ? { arrangedQty: mi.arrangedQty, unarrangedQty: mi.unarrangedQty } : {}),
            status: itemAvailStatus,
          };
        }

        let nextMrStatus = 'Pending';
        if (mrShort === 0 && availableItemCount === matchedItems.length) {
          nextMrStatus = 'Available';
        } else if (availableItemCount > 0 || partialItemCount > 0 || mrAllocatedAvailable > 0) {
          nextMrStatus = 'Partially Available';
        }

        const nextAvailabilityJson = JSON.stringify(nextAvailabilityMap);
        const mrChanged =
          mr.requiredQty !== mrRequired ||
          mr.availableQty !== mrAllocatedAvailable ||
          mr.shortQty !== mrShort ||
          mr.status !== nextMrStatus ||
          mr.itemAvailabilityDataRaw !== nextAvailabilityJson;

        if (mrChanged) {
          mrUpdatedIds.push(mr.mrId);
          mrUpdatesBatch.push({
            rowIndex: mr.rowIndex,
            expectedId: mr.mrId,
            values: {
              'Required Qty': mrRequired,
              'Available Qty': mrAllocatedAvailable,
              'Short Qty': mrShort,
              'Status': nextMrStatus,
              'Item Availability Data': nextAvailabilityJson,
            },
          });
        }
      }
    } else if (orderHasShortage && (targetStatus === LIFECYCLE.MATERIAL_REQUIRED || ord['Fulfillment Mode'])) {
      // No active MR exists yet for this Material Required order — create one
      const shortageItems = evaluatedItems.filter((ei) => ei.shortQty > 0);
      const targetItems = shortageItems.length > 0 ? shortageItems : evaluatedItems;
      const totalRequired = targetItems.reduce((sum, i) => sum + i.requiredQty, 0);
      const totalAvailable = targetItems.reduce((sum, i) => sum + i.reservedQty, 0);
      const totalShort = targetItems.reduce((sum, i) => sum + i.shortQty, 0);
      const partNoStr = shortageItems.map((i) => i.partNo).filter(Boolean).join(', ');
      const descriptionStr = shortageItems.map((i) => i.description || i.partNo).filter(Boolean).join(', ');

      const itemAvailMap = {};
      for (const si of targetItems) {
        const key = si.itemId || si.partNo;
        itemAvailMap[key] = {
          partNo: si.partNo,
          requiredQty: si.requiredQty,
          availableQty: si.reservedQty,
          shortQty: si.shortQty,
          ...(ord['Fulfillment Mode'] ? { arrangedQty: si.arrangedQty, unarrangedQty: si.unarrangedQty } : {}),
          status: si.shortQty === 0 ? 'Available' : (si.reservedQty > 0 ? 'Partially Available' : 'Pending'),
        };
      }

      mrRowsToCreate.push({
        orderId: ord.orderId,
        row: {
          'Order ID': ord.orderId,
          'Order Item ID': '',
          'Part No': partNoStr,
          'Description': descriptionStr,
          'Required Qty': totalRequired,
          'Available Qty': totalAvailable,
          'Short Qty': totalShort,
          'Required By Date': normalizeExcelDate(ord['Expected Delivery Date']) || parseText(ord['Expected Delivery Date']) || '',
          'Request Date': today,
          'Requested By': user,
          'Department': parseText(ord['Division']) || 'Orders',
          'Request Type': 'Purchase',
          'Priority': parseText(ord['Priority']) || 'Normal',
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
          'Item Availability Data': JSON.stringify(itemAvailMap),
        },
      });
    }
  }

  return {
    physicalStockMap,
    isRecoveryRun,
    changedParts,
    activeOrdersCount: activeOrders.length,
    itemUpdates,
    orderUpdates,
    mrUpdatesBatch,
    mrRowsToCreate,
    existingMRIds,
    movedToAvailable,
    movedToProcessing,
    movedToMR,
    mrUpdatedIds,
    orderStatusesMap,
    orderStagesMap,
    orderShortagesMap,
    orderItemsCountMap,
  };
}

/**
 * Internal un-mutexed stock recalculation logic.
 */
async function _executeStockRecalculation({ forceRefresh = false, user = 'System' } = {}) {
  const tStart = performance.now();
  const { readTransaction } = await import('../fulfillment/service.js');
  const { stockOperations } = await import('../fulfillment/stock.mjs');
  const { INVENTORY_SHEET_NAME } = await import('../googleSheets/sheetConfig.js');
  const tx = await readTransaction();
  const nowIso = new Date().toISOString();
  const { ops, plan, deferred, pendingParts = [] } = stockOperations(tx.db, tx.headers, INVENTORY_SHEET_NAME, user, nowIso, lastInventorySnapshot);
  const updatedIds = new Set(plan.orderUpdates.map(u => u.orderId));
  for (const op of ops) {
    const row = tx.db[op.sheet]?.find(r => r._index === op.index);
    const orderId = row?.['Order ID'] || op.values['Order ID'];
    if (orderId) updatedIds.add(orderId);
  }
  for (const u of plan.itemUpdates) updatedIds.add(tx.db.Order_Items.find(i => i.__rowIndex === u.rowIndex)['Order ID']);
  const improvements = new Set(plan.itemUpdates.filter(u => u.values['Short Qty'] < Number(tx.db.Order_Items.find(i => i.__rowIndex === u.rowIndex)['Short Qty'] || 0)).map(u => tx.db.Order_Items.find(i => i.__rowIndex === u.rowIndex)['Order ID']));
  if (ops.length) ops.push({ sheet: 'Activity_Log', values: { 'Activity ID': 'STOCK-' + crypto.randomUUID(), 'Entity Type': 'Orders', Action: 'Stock Reservations Recalculated', 'Performed By': user, Department: 'Orders', Timestamp: nowIso, Remark: `${plan.activeOrdersCount} checked; ${updatedIds.size} updated` } });
  await tx.commit(ops);
  if (!deferred) lastInventorySnapshot = plan.physicalStockMap;
  const totalMs = Number((performance.now() - tStart).toFixed(1));
  return {
    checkedOrders: plan.activeOrdersCount, ordersUpdated: updatedIds.size,
    itemsUpdated: plan.itemUpdates.length, unchangedOrders: plan.activeOrdersCount - updatedIds.size,
    partialImprovements: [...improvements].filter(id => !plan.movedToAvailable.includes(id)).length,
    failedRecords: 0, movedToAvailable: plan.movedToAvailable, movedToMR: plan.movedToMR,
    movedToProcessing: plan.movedToProcessing, mrUpdated: plan.mrUpdatedIds,
    mrCreatedCount: plan.mrRowsToCreate.length, changedParts: plan.changedParts,
    changedPartsCount: plan.changedParts.length, isRecoveryRun: plan.isRecoveryRun,
    orderStatusesMap: plan.orderStatusesMap, orderStagesMap: plan.orderStagesMap,
    orderShortagesMap: plan.orderShortagesMap, orderItemsCountMap: plan.orderItemsCountMap,
    timingMs: { totalMs },
    deferred: !!deferred, pendingParts,
  };
}

/**
 * Public Mutex-wrapped Stock Reservation & Reconciliation Engine.
 * Coalesces overlapping concurrent runs to prevent duplicate writes.
 */
export async function recalculateAllStockReservations({ forceFresh = false, forceRefresh = false, user = 'System' } = {}) {
  const effectiveForce = Boolean(forceFresh || forceRefresh);
  if (activeReconciliationPromise) {
    return activeReconciliationPromise;
  }

  activeReconciliationPromise = stockReservationMutex
    .runExclusive(() => _executeStockRecalculation({ forceRefresh: effectiveForce, user }))
    .finally(() => {
      activeReconciliationPromise = null;
    });

  return activeReconciliationPromise;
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

    if (sourceOrderRow['Fulfillment Mode'] || destOrderRow['Fulfillment Mode']) return { success: false, error: 'Managed fulfillment reservations cannot be transferred through the legacy form.' };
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

    if (sourceItems.length !== 1 || destItems.length !== 1) return { success: false, error: 'Duplicate part numbers require exact Order Item IDs; transfer is blocked.' };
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
