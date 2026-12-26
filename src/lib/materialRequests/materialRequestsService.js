import { readSheet, getRows, appendRows, updateRow, ensureColumns } from '../googleSheets/googleSheetsService.js';
import { SHEET_NAMES } from '../googleSheets/sheetConfig.js';
import { generateId } from '../ids.js';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '../googleSheets/sheetHelpers.js';
import { logActivity } from '../activityLog.js';
import { getOrderWithItems, submitOrderItemsToCompany } from '../orders/ordersService.js';
import { recalculateAllStockReservations } from '../orders/reservationService.js';
import { resolveDateRange, isDateInRange } from '../utils/datePresets.js';
import { triggerEmailNotification, EMAIL_EVENTS } from '../email/emailService.js';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Additive columns for order-level arrangement + delivery details and item arrangements.
// Added lazily and idempotently via ensureColumns — never reorders or rewrites existing columns.
const MR_NEW_COLUMNS = [
  'Arranging From', 'Arrangement Order Number', 'Arrangement Order Date',
  'Delivery Under', 'Tracking ID', 'Estimated Time Arrival',
  'Details Completed', 'Item Arrangement Data', 'Item Availability Data',
  'Completed Date', 'Completed By',
];
const MR_ARRANGEMENT_FIELDS = MR_NEW_COLUMNS;
const MR_DATE_FIELDS = ['Required By Date', 'Arrangement Order Date', 'Approval Date', 'Completed Date'];
const MR_TEXT_FIELDS = ['Arranging From', 'Arrangement Order Number', 'Delivery Under', 'Tracking ID', 'Estimated Time Arrival', 'Admin Remark'];

const MR_COMPLETION_SOURCE_FIELDS = [
  'Required By Date', 'Admin Remark',
  'Arranging From', 'Arrangement Order Number', 'Arrangement Order Date',
  'Delivery Under', 'Tracking ID', 'Estimated Time Arrival', 'Item Arrangement Data',
];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

async function ensureMaterialRequestColumns() {
  await ensureColumns(SHEET_NAMES.MATERIAL_REQUESTS, MR_NEW_COLUMNS);
}

function rowToObject(rowArray, headerIndex) {
  const rowObj = {};
  headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
    if (original) rowObj[original] = rowArray[colIndex];
    if (baseNormalized) rowObj[baseNormalized] = rowArray[colIndex];
  });
  return rowObj;
}

function parseItemArrangementData(raw) {
  if (!raw) return {};
  const str = String(raw).trim();
  if (!str) return {};
  try {
    const parsed = JSON.parse(str);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Calculates item-level arrangement AND warehouse stock availability metrics
 * for each item in an MR. `arrangedQty` stays strictly procurement-only and
 * is never treated as physical warehouse stock.
 */
export function calculateItemArrangements(items = [], itemArrangementData = {}, itemAvailabilityData = {}) {
  return items.map((item) => {
    const key = parseText(item.orderItemId || item.partNo || '');
    const data = itemArrangementData[key] || itemArrangementData[item.partNo] || {};
    const availData = itemAvailabilityData[key] || itemAvailabilityData[item.partNo] || null;

    const requiredQty = parseNumberOrZero(item.requiredQty || item.orderedQty);
    const reservedQty = availData && availData.availableQty !== undefined
      ? parseNumberOrZero(availData.availableQty)
      : parseNumberOrZero(item.reservedQty);
    const shortQty = availData && availData.shortQty !== undefined
      ? parseNumberOrZero(availData.shortQty)
      : parseNumberOrZero(item.shortQty);

    // Shortage quantity is the arrangement target. Items with 0 shortage are already in stock (0 needed).
    const isShort = shortQty > 0;
    const targetQty = isShort ? shortQty : 0;

    const rawArranged = parseNumberOrZero(data.arrangedQty);
    const arrangedQty = isShort ? Math.max(0, Math.min(rawArranged, targetQty)) : 0;
    const remainingQty = isShort ? Math.max(0, targetQty - arrangedQty) : 0;

    let itemArrangementStatus = 'Arranged';
    if (isShort) {
      if (arrangedQty >= targetQty) {
        itemArrangementStatus = 'Arranged';
      } else if (arrangedQty > 0) {
        itemArrangementStatus = 'Partially Arranged';
      } else {
        itemArrangementStatus = 'Pending';
      }
    }

    const itemAvailabilityStatus = shortQty === 0
      ? 'Available'
      : (reservedQty > 0 ? 'Partially Available' : 'Pending');

    return {
      ...item,
      orderItemId: item.orderItemId || '',
      partNo: item.partNo || '',
      description: item.description || '',
      requiredQty,
      availableQty: parseNumberOrZero(item.availableQty),
      reservedQty,
      allocatedAvailableQty: reservedQty,
      shortQty,
      targetQty,
      arrangedQty,
      remainingQty,
      itemArrangementStatus,
      itemAvailabilityStatus,
      arrangementRemark: parseText(data.remark || ''),
    };
  });
}

/**
 * Computes overall MR progress and status. Preserves reconciled warehouse stock
 * availability statuses ('Available', 'Partially Available') as well as terminal
 * statuses ('Completed', 'Cancelled').
 */
export function calculateOverallMRProgress(enrichedItems = [], physicalStatus = 'Pending', orderLifecycle = '') {
  const totalItems = enrichedItems.length;
  const shortItemsCount = enrichedItems.filter((i) => (i.shortQty || 0) > 0).length;

  const arrangedItems = enrichedItems.filter((i) => i.itemArrangementStatus === 'Arranged').length;
  const partiallyArrangedItems = enrichedItems.filter((i) => i.itemArrangementStatus === 'Partially Arranged').length;
  const pendingItems = enrichedItems.filter((i) => i.itemArrangementStatus === 'Pending').length;

  const arrangementProgress = `${arrangedItems}/${totalItems}`;
  const progressPercentage = totalItems > 0 ? Math.round((arrangedItems / totalItems) * 100) : 0;

  const physLower = String(physicalStatus || '').trim().toLowerCase();
  const lcLower = String(orderLifecycle || '').trim().toLowerCase();

  let computedStatus = physicalStatus || 'Pending';
  if (physLower === 'completed' || physLower === 'cancelled') {
    computedStatus = physicalStatus;
  } else if (physLower === 'available') {
    computedStatus = 'Available';
  } else if (physLower === 'partially available') {
    computedStatus = 'Partially Available';
  } else if (lcLower === 'delivered' || lcLower === 'closed') {
    computedStatus = 'Completed';
  } else if (totalItems > 0 && shortItemsCount === 0) {
    computedStatus = 'Available';
  } else if (totalItems > 0 && arrangedItems === totalItems) {
    computedStatus = 'Arranged';
  } else if (partiallyArrangedItems > 0 || (shortItemsCount > 0 && arrangedItems > (totalItems - shortItemsCount))) {
    computedStatus = 'Partially Arranged';
  } else {
    computedStatus = 'Pending';
  }

  return {
    totalItems,
    arrangedItems,
    partiallyArrangedItems,
    pendingItems,
    arrangementProgress,
    progressPercentage,
    status: computedStatus,
  };
}

function isDetailsCompleted(row) {
  const flag = parseText(row['Details Completed']).toLowerCase();
  if (flag === 'yes' || flag === 'true' || flag === '1') return true;
  if (flag === 'no' || flag === 'false' || flag === '0') return false;
  return MR_COMPLETION_SOURCE_FIELDS.some((field) => parseText(row[field]) !== '');
}

function serializeMaterialRequest(row, orderCustomerMap, lifecycleMap) {
  const orderId = parseText(row['Order ID']);
  const orderItemId = parseText(row['Order Item ID']);
  const partNo = parseText(row['Part No']);
  const rawItemArrangement = parseItemArrangementData(row['Item Arrangement Data']);
  const rawItemAvailability = parseItemArrangementData(row['Item Availability Data']);

  return {
    mrId: parseText(row['Material Request ID']),
    orderId,
    orderItemId,
    customerName: (orderCustomerMap && orderId) ? (orderCustomerMap.get(orderId) || '—') : '—',
    partNo,
    description: parseText(row['Description']),
    requiredQty: parseNumber(row['Required Qty']),
    availableQty: parseNumber(row['Available Qty']),
    shortQty: parseNumber(row['Short Qty']),
    requiredByDate: normalizeExcelDate(row['Required By Date']) || parseText(row['Required By Date']) || '',
    requestDate: normalizeExcelDate(row['Request Date']) || parseText(row['Request Date']) || '',
    requestedBy: parseText(row['Requested By']),
    department: parseText(row['Department']),
    requestType: parseText(row['Request Type']),
    priority: parseText(row['Priority']),
    adminStatus: parseText(row['Admin Status']),
    adminRemark: parseText(row['Admin Remark']),
    approvalDate: normalizeExcelDate(row['Approval Date']) || parseText(row['Approval Date']) || '',
    status: parseText(row['Status']) || 'Pending',
    procurementType: parseText(row['Request Type']) || 'Purchase',
    arrangingFrom: parseText(row['Arranging From']),
    arrangementOrderNumber: parseText(row['Arrangement Order Number']),
    arrangementOrderDate: normalizeExcelDate(row['Arrangement Order Date']) || parseText(row['Arrangement Order Date']) || '',
    deliveryUnder: parseText(row['Delivery Under']),
    trackingId: parseText(row['Tracking ID']),
    estimatedTimeArrival: parseText(row['Estimated Time Arrival']),
    completedDate: normalizeExcelDate(row['Completed Date']) || parseText(row['Completed Date']) || '',
    completedBy: parseText(row['Completed By']),
    itemArrangementData: rawItemArrangement,
    itemAvailabilityData: rawItemAvailability,
    detailsCompleted: isDetailsCompleted(row),
    orderLifecycle: (lifecycleMap && orderId) ? (lifecycleMap.get(orderId) || undefined) : undefined,
    isOrderLevel: !orderItemId && !partNo,
    __rowIndex: row.__rowIndex,
  };
}

async function buildOrderCustomerMap() {
  const orderCustomerMap = new Map();
  const lifecycleMap = new Map();
  try {
    const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });
    for (const row of dataRows) {
      const rowObj = rowToObject(row, headerIndex);
      const oid = parseText(rowObj['Order ID']);
      const cname = parseText(rowObj['Customer Name']);
      if (oid && cname) orderCustomerMap.set(oid, cname);
      if (oid) lifecycleMap.set(oid, parseText(rowObj['Order Status']) || 'Processing');
    }
  } catch (_) { /* omit */ }
  return { orderCustomerMap, lifecycleMap };
}

async function getSynthesizedMREntries(existingOrderIds) {
  const result = [];
  try {
    const [ordersRead, itemsRead] = await Promise.all([
      readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true }),
      readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true }),
    ]);

    const orderRows = ordersRead.dataRows.map((row) => rowToObject(row, ordersRead.headerIndex));
    const itemRows = itemsRead.dataRows.map((row) => rowToObject(row, itemsRead.headerIndex));

    const itemsByOrder = new Map();
    for (const irow of itemRows) {
      const oid = parseText(irow['Order ID'] || irow['order id']);
      if (!oid) continue;
      if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
      itemsByOrder.get(oid).push(irow);
    }

    for (const orow of orderRows) {
      const oid = parseText(orow['Order ID'] || orow['order id']);
      if (!oid) continue;
      const ost = parseText(orow['Order Status'] || orow['order status']).trim().toLowerCase();
      const isMRStage = ost.includes('material required');
      const isPreInvoice = ost === 'processing' || ost === 'won' || ost === 'material available' || isMRStage;

      if (!isPreInvoice) continue;
      if (existingOrderIds.has(oid)) continue;

      const orderItems = itemsByOrder.get(oid) || [];
      const shortItems = orderItems.filter((i) => (parseNumber(i['Short Qty'] || i['short qty']) || 0) > 0);

      if (isMRStage || shortItems.length > 0) {
        let sumReq = 0;
        let sumAvail = 0;
        let sumShort = 0;
        const partDescs = [];

        const targetItems = shortItems.length > 0 ? shortItems : orderItems;
        for (const item of targetItems) {
          const req = parseNumber(item['Required Qty']) || parseNumber(item['Ordered Qty']) || 0;
          const avail = parseNumber(item['Available Qty']) || 0;
          const short = parseNumber(item['Short Qty']) || 0;
          sumReq += req;
          sumAvail += avail;
          sumShort += short;
          const pno = parseText(item['Part No']);
          const desc = parseText(item['Description']);
          if (pno || desc) {
            partDescs.push(`${desc || pno}${short > 0 ? ` (Short: ${short})` : ''}`);
          }
        }

        const mappedItems = orderItems.map((item) => ({
          orderItemId: parseText(item['Order Item ID'] || item['order item id']),
          partNo: parseText(item['Part No'] || item['part no']),
          description: parseText(item['Description'] || item['description']),
          hsnCode: parseText(item['HSN Code'] || item['hsn code']),
          uom: parseText(item['UOM'] || item['uom']),
          requiredQty: parseNumber(item['Required Qty']) || parseNumber(item['Ordered Qty']) || 0,
          availableQty: parseNumber(item['Available Qty']) || 0,
          reservedQty: parseNumber(item['Reserved Qty']) || 0,
          shortQty: parseNumber(item['Short Qty']) || 0,
          fulfillmentType: parseText(item['Fulfillment Type']),
        }));

        const enrichedItems = calculateItemArrangements(mappedItems, {});
        const progress = calculateOverallMRProgress(enrichedItems, 'Pending', 'Material Required');

        result.push({
          mrId: `MR-STAGE-${oid}`,
          orderId: oid,
          orderItemId: '',
          customerName: parseText(orow['Customer Name']) || '—',
          partNo: shortItems[0] ? parseText(shortItems[0]['Part No']) : '',
          description: partDescs.join(', ') || 'Material Shortage',
          requiredQty: sumReq,
          availableQty: sumAvail,
          shortQty: sumShort,
          requiredByDate: normalizeExcelDate(orow['Expected Delivery Date']) || parseText(orow['Expected Delivery Date']) || '',
          requestDate: normalizeExcelDate(orow['Order Date']) || parseText(orow['Order Date']) || '',
          requestedBy: parseText(orow['Created By']) || 'System',
          department: parseText(orow['Division']) || 'Orders',
          requestType: 'Purchase',
          priority: parseText(orow['Priority']) || 'Normal',
          adminStatus: '',
          adminRemark: parseText(orow['Order Remark']) || '',
          approvalDate: '',
          status: progress.status,
          procurementType: 'Purchase',
          arrangingFrom: '',
          arrangementOrderNumber: '',
          arrangementOrderDate: '',
          deliveryUnder: '',
          trackingId: '',
          estimatedTimeArrival: '',
          itemArrangementData: {},
          detailsCompleted: false,
          orderLifecycle: 'Material Required',
          isOrderLevel: true,
          items: enrichedItems,
          totalItems: progress.totalItems,
          arrangedItems: progress.arrangedItems,
          partiallyArrangedItems: progress.partiallyArrangedItems,
          pendingItems: progress.pendingItems,
          arrangementProgress: progress.arrangementProgress,
          progressPercentage: progress.progressPercentage,
        });
      }
    }
  } catch (err) {
    console.warn('[materialRequests] Could not synthesize MRs from Orders:', err.message);
  }
  return result;
}

/**
 * Returns all Material Requests enriched with item arrangement metrics.
 */
export async function getMaterialRequests({ status, orderId } = {}) {
  const [rows, { orderCustomerMap, lifecycleMap }] = await Promise.all([
    getRows(SHEET_NAMES.MATERIAL_REQUESTS),
    buildOrderCustomerMap(),
  ]);

  const existingOrderIds = new Set();
  const physicalList = [];

  for (const row of rows) {
    const mrId = parseText(row['Material Request ID']);
    const oid = parseText(row['Order ID']);
    if (!mrId) continue;
    if (oid) existingOrderIds.add(oid);

    const serialized = serializeMaterialRequest(row, orderCustomerMap, lifecycleMap);
    physicalList.push({ row, serialized });
  }

  // Load synthesized MRs for orders without physical MR rows
  const synthesizedList = await getSynthesizedMREntries(existingOrderIds);

  // Read items for physical MRs in one batch
  const itemRows = await getRows(SHEET_NAMES.ORDER_ITEMS);
  const itemsByOrder = new Map();
  for (const irow of itemRows) {
    const oid = parseText(irow['Order ID'] || irow['order id']);
    if (!oid) continue;
    if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
    itemsByOrder.get(oid).push({
      orderItemId: parseText(irow['Order Item ID'] || irow['order item id']),
      partNo: parseText(irow['Part No'] || irow['part no']),
      description: parseText(irow['Description'] || irow['description']),
      hsnCode: parseText(irow['HSN Code'] || irow['hsn code']),
      uom: parseText(irow['UOM'] || irow['uom']),
      requiredQty: parseNumber(irow['Required Qty'] || irow['ordered qty']) || 0,
      availableQty: parseNumber(irow['Available Qty'] || irow['available qty']) || 0,
      reservedQty: parseNumber(irow['Reserved Qty'] || irow['reserved qty']) || 0,
      shortQty: parseNumber(irow['Short Qty'] || irow['short qty']) || 0,
      fulfillmentType: parseText(irow['Fulfillment Type']),
    });
  }

  const physicalEnriched = physicalList.map(({ serialized }) => {
    const items = serialized.orderId ? (itemsByOrder.get(serialized.orderId) || []) : [];
    const enrichedItems = calculateItemArrangements(items, serialized.itemArrangementData, serialized.itemAvailabilityData);
    const progress = calculateOverallMRProgress(enrichedItems, serialized.status, serialized.orderLifecycle);

    return {
      ...serialized,
      items: enrichedItems,
      totalItems: progress.totalItems,
      arrangedItems: progress.arrangedItems,
      partiallyArrangedItems: progress.partiallyArrangedItems,
      pendingItems: progress.pendingItems,
      arrangementProgress: progress.arrangementProgress,
      progressPercentage: progress.progressPercentage,
      status: progress.status,
    };
  });

  let combined = [...physicalEnriched, ...synthesizedList];

  if (orderId) {
    combined = combined.filter((r) => r.orderId === orderId);
  }

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'material required') {
      combined = combined.filter((r) => {
        const st = (r.status || '').toLowerCase();
        const lc = (r.orderLifecycle || '').toLowerCase();
        const isPostMR = ['processing', 'invoice', 'payment', 'dispatch', 'delivery', 'delivered', 'closed', 'cancelled'].includes(lc);
        return st !== 'cancelled' && st !== 'completed' && !isPostMR && (lc === 'material required' || (r.shortQty || 0) > 0);
      });
    } else if (wanted === 'all' || wanted === 'history') {
      // keep all
    } else {
      combined = combined.filter((r) =>
        (r.status || '').toLowerCase() === wanted ||
        (r.orderLifecycle || '').toLowerCase() === wanted
      );
    }
  } else {
    // Default active view for /orders/material-requests: return only active MRs (Pending, Partially Arranged, Arranged)
    combined = combined.filter((r) => {
      const st = (r.status || '').toLowerCase();
      const lc = (r.orderLifecycle || '').toLowerCase();
      const isPostMR = ['processing', 'invoice', 'payment', 'dispatch', 'delivery', 'delivered', 'closed', 'cancelled'].includes(lc);
      return st !== 'cancelled' && st !== 'completed' && !isPostMR;
    });
  }

  combined.sort((a, b) => {
    const dateA = normalizeExcelDate(a.requestDate) || '';
    const dateB = normalizeExcelDate(b.requestDate) || '';
    return dateB.localeCompare(dateA);
  });

  return combined;
}

export async function getMaterialRequestsPage({ status, search, customer, department, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const allMRs = await getMaterialRequests({ status });
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  const filtered = allMRs.filter((mr) => {
    if (search) {
      const term = String(search).trim().toLowerCase();
      if (term) {
        const searchable = [
          mr.mrId,
          mr.orderId,
          mr.customerName,
          mr.partNo,
          mr.description,
          mr.requestedBy,
          mr.arrangingFrom,
          mr.trackingId,
        ]
          .join(' ')
          .toLowerCase();
        if (!searchable.includes(term)) return false;
      }
    }

    if (customer) {
      const term = String(customer).trim().toLowerCase();
      if (term && !(mr.customerName || '').toLowerCase().includes(term)) {
        return false;
      }
    }

    if (department && (mr.department || '') !== department) {
      return false;
    }

    if (status) {
      const wanted = String(status).trim().toLowerCase();
      if (wanted !== 'active' && wanted !== 'material required' && wanted !== 'all' && wanted !== 'history') {
        if ((mr.status || mr.adminStatus || '').toLowerCase() !== wanted) {
          return false;
        }
      }
    }

    if (!isDateInRange(mr.requestDate || mr.requiredByDate, dateFrom, dateTo)) {
      return false;
    }

    return true;
  });

  const total = filtered.length;
  const safeLimit = Math.min(Math.max(Number.parseInt(limit ?? 20, 10) || 20, 1), 100);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(Number.parseInt(page ?? 1, 10) || 1, 1), totalPages);
  const start = (safePage - 1) * safeLimit;
  const data = filtered.slice(start, start + safeLimit);

  const customers = [...new Set(allMRs.map((m) => m.customerName).filter((c) => c && c !== '—'))];
  const departments = [...new Set(allMRs.map((m) => m.department).filter(Boolean))];
  const statuses = [...new Set(allMRs.map((m) => m.status).filter(Boolean))];

  return {
    data,
    total,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages,
      hasNextPage: safePage < totalPages,
      hasPreviousPage: safePage > 1,
    },
    filterOptions: {
      customers,
      departments,
      statuses,
    },
  };
}

/**
 * Returns full MR details for detail page including enriched items and progress metrics.
 */
export async function getMaterialRequest(mrId) {
  if (String(mrId || '').startsWith('MR-STAGE-')) {
    const orderId = mrId.replace('MR-STAGE-', '');
    try {
      const orderData = await getOrderWithItems(orderId, { fresh: false });
      if (orderData && orderData.order) {
        const { order, items, summary } = orderData;
        const enrichedItems = calculateItemArrangements(items || [], {});
        const progress = calculateOverallMRProgress(enrichedItems, 'Pending', 'Material Required');

        return {
          mrId,
          orderId,
          customerName: order.customerName || '—',
          requiredQty: summary?.totalRequired || 0,
          availableQty: summary?.totalAvailable || 0,
          shortQty: summary?.totalShort || 0,
          requestDate: order.orderDate || '',
          requiredByDate: order.expectedDeliveryDate || '',
          requestedBy: order.createdBy || 'System',
          department: order.division || 'Orders',
          priority: order.priority || 'Normal',
          status: progress.status,
          orderLifecycle: 'Material Required',
          itemArrangementData: {},
          order,
          items: enrichedItems,
          summary,
          totalItems: progress.totalItems,
          arrangedItems: progress.arrangedItems,
          partiallyArrangedItems: progress.partiallyArrangedItems,
          pendingItems: progress.pendingItems,
          arrangementProgress: progress.arrangementProgress,
          progressPercentage: progress.progressPercentage,
        };
      }
    } catch (_) { /* fallback */ }
  }

  let rows = await getRows(SHEET_NAMES.MATERIAL_REQUESTS);
  let row = rows.find((r) => parseText(r['Material Request ID']) === mrId);

  // Fallback: If not found in memory cache, force-refresh sheet cache to ensure newly created MRs are found!
  if (!row) {
    try {
      rows = await getRows(SHEET_NAMES.MATERIAL_REQUESTS, { forceRefresh: true });
      row = rows.find((r) => parseText(r['Material Request ID']) === mrId);
    } catch { /* ignore */ }
  }

  if (!row) return null;

  const orderId = parseText(row['Order ID']);
  let customerName = '—';
  let order = null;
  let items = [];
  let summary = null;

  if (orderId) {
    try {
      const orderData = await getOrderWithItems(orderId, { fresh: false });
      if (orderData) {
        order = orderData.order;
        items = orderData.items || [];
        summary = orderData.summary || null;
        customerName = orderData.order?.customerName || '—';
      }
    } catch (_) { /* omit */ }
  }

  const serialized = serializeMaterialRequest(
    row,
    new Map(orderId ? [[orderId, customerName]] : []),
    new Map(orderId && order ? [[orderId, order.orderStatus]] : [])
  );

  const enrichedItems = calculateItemArrangements(items, serialized.itemArrangementData, serialized.itemAvailabilityData);
  const progress = calculateOverallMRProgress(enrichedItems, serialized.status, serialized.orderLifecycle);

  return {
    ...serialized,
    customerName,
    order,
    items: enrichedItems,
    summary,
    totalItems: progress.totalItems,
    arrangedItems: progress.arrangedItems,
    partiallyArrangedItems: progress.partiallyArrangedItems,
    pendingItems: progress.pendingItems,
    arrangementProgress: progress.arrangementProgress,
    progressPercentage: progress.progressPercentage,
    status: progress.status,
  };
}

/**
 * Finds any non-cancelled Material Request for the given Order ID.
 */
export async function findMRByOrder(orderId, existingMRsMap = null) {
  if (existingMRsMap && existingMRsMap.has(orderId)) {
    return existingMRsMap.get(orderId).mrId;
  }
  const { dataRows, headerIndex } = await readSheet(SHEET_NAMES.MATERIAL_REQUESTS);
  for (const rowArray of dataRows) {
    const rowObj = rowToObject(rowArray, headerIndex);
    if (
      parseText(rowObj['Order ID']) === orderId &&
      parseText(rowObj['Material Request ID']).trim() !== '' &&
      parseText(rowObj['Status']).toLowerCase() !== 'cancelled'
    ) {
      return parseText(rowObj['Material Request ID']);
    }
  }
  return '';
}

/**
 * Finds an active (non-cancelled, non-completed) Material Request for the given Order ID.
 */
async function findActiveMRByOrder(orderId, existingMRsMap = null) {
  if (existingMRsMap && existingMRsMap.has(orderId)) {
    const entry = existingMRsMap.get(orderId);
    if (entry.status !== 'completed' && entry.status !== 'cancelled') {
      return entry.mrId;
    }
  }
  const { dataRows, headerIndex } = await readSheet(SHEET_NAMES.MATERIAL_REQUESTS);
  for (const rowArray of dataRows) {
    const rowObj = rowToObject(rowArray, headerIndex);
    if (
      parseText(rowObj['Order ID']) === orderId &&
      parseText(rowObj['Material Request ID']).trim() !== '' &&
      parseText(rowObj['Status']).toLowerCase() !== 'cancelled' &&
      parseText(rowObj['Status']).toLowerCase() !== 'completed'
    ) {
      return parseText(rowObj['Material Request ID']);
    }
  }
  return '';
}

/**
 * Resolves/completes active Material Request for an order when all materials become available.
 */
export async function resolveMaterialRequestForOrder(orderId, user = 'System', options = {}) {
  const mrId = await findMRByOrder(orderId, options.existingMRsMap);
  if (!mrId) return { success: true, resolved: false };
  return await updateMaterialRequest(
    mrId,
    {
      Status: 'Completed',
      'Short Qty': 0,
      'Admin Remark': 'Auto-resolved: all required materials are now available in inventory.',
      'Details Completed': 'Yes',
      'Completed Date': todaySheetDate(),
      'Completed By': user,
    },
    user
  );
}

/**
 * Creates exactly ONE Material Request per Order (order-level).
 */
export async function createMaterialRequest(orderId, user = 'System', options = {}) {
  const today = todaySheetDate();
  const normalizedOrderId = parseText(orderId);

  if (!normalizedOrderId) {
    return { success: false, error: 'orderId is required.' };
  }

  let order = options.order || null;
  let items = options.items || null;
  let summary = options.summary || null;

  if (!items || !summary) {
    let orderData = null;
    try {
      orderData = await getOrderWithItems(normalizedOrderId);
    } catch (_) {
      orderData = null;
    }

    if (!orderData || !orderData.order) {
      return { success: false, error: 'Order not found.' };
    }
    order = orderData.order;
    items = orderData.items;
    summary = orderData.summary;
  }

  const orderStatus = order ? (order.orderStatus || order['Order Status'] || '') : '';
  if (['Cancelled', 'Delivered', 'Closed'].includes(orderStatus)) {
    return { success: false, error: `Order is ${orderStatus} — cannot create a Material Request.` };
  }

  if (!items || items.length === 0) {
    return { success: false, error: 'Order has no items. Nothing to request.' };
  }

  const shortageItems = items.filter((i) => (i.shortQty || 0) > 0);
  if (shortageItems.length === 0 && (!summary || !summary.hasShortage)) {
    return {
      success: false,
      error: 'No material shortage for this order — a Material Request is not required.',
    };
  }

  const targetItems = shortageItems.length > 0 ? shortageItems : items;

  const totalRequired = targetItems.reduce((sum, i) => sum + (i.requiredQty || i.orderedQty || 0), 0);
  const totalAvailable = targetItems.reduce((sum, i) => sum + (i.reservedQty || i.availableQty || 0), 0);
  const totalShort = targetItems.reduce((sum, i) => sum + (i.shortQty || 0), 0);
  const partNoStr = shortageItems.map((i) => i.partNo).filter(Boolean).join(', ');
  const descriptionStr = shortageItems.map((i) => i.description || i.partNo).filter(Boolean).join(', ');

  const duplicateMRId = await findActiveMRByOrder(normalizedOrderId, options.existingMRsMap);
  if (duplicateMRId) {
    await updateMaterialRequest(
      duplicateMRId,
      {
        'Required Qty': totalRequired,
        'Available Qty': totalAvailable,
        'Short Qty': totalShort,
        'Part No': partNoStr,
        'Description': descriptionStr,
      },
      user,
      { skipOrderToCompanySync: true, markDetailsCompleted: false }
    );
    return {
      success: true,
      mrId: duplicateMRId,
      orderId: normalizedOrderId,
      shortQty: totalShort,
      existingMRId: duplicateMRId,
      updated: true,
    };
  }

  const mrId = await generateId(SHEET_NAMES.MATERIAL_REQUESTS);
  await ensureMaterialRequestColumns();

  const mrRow = {
    'Material Request ID': mrId,
    'Order ID': normalizedOrderId,
    'Order Item ID': '',
    'Part No': partNoStr,
    'Description': descriptionStr,
    'Required Qty': totalRequired,
    'Available Qty': totalAvailable,
    'Short Qty': totalShort,
    'Required By Date': normalizeExcelDate(order.expectedDeliveryDate) || parseText(order.expectedDeliveryDate) || '',
    'Request Date': today,
    'Requested By': user,
    'Department': order.division || 'Orders',
    'Request Type': 'Purchase',
    'Priority': order.priority || 'Normal',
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
  };

  await appendRows(SHEET_NAMES.MATERIAL_REQUESTS, [mrRow]);

  logActivity({
    type: 'Material Request Created',
    user,
    message: `Material Request ${mrId} created for Order ${normalizedOrderId} (Customer: ${order.customerName || '—'}, ${items.length} item(s), ${shortageItems.length} short, shortage qty ${totalShort})`,
    meta: {
      entityType: 'Material Requests',
      department: 'Orders',
      entityId: mrId,
      orderId: normalizedOrderId,
      totalShort,
      itemsCount: items.length,
    },
  });

  // Trigger email notification in background (non-blocking for fast response)
  Promise.resolve().then(() => {
    triggerEmailNotification({
      event: EMAIL_EVENTS.MATERIAL_REQUIRED,
      orderId: normalizedOrderId,
      previousStage: 'Processing',
      newStage: 'Material Required',
      recordData: {
        id: mrId,
        customerName: order.customerName || '—',
        orderDate: order.orderDate || '',
        totalOrderAmount: order.totalOrderAmount || 0,
        orderStatus: 'Material Required',
      },
      extraDetails: { user, recordId: mrId },
    }).catch((e) => console.warn('[MR] Background email error:', e.message));
  });

  return {
    success: true,
    mrId,
    orderId: normalizedOrderId,
    shortQty: summary.totalShort,
    itemsCount: items.length,
  };
}

/**
 * Updates a Material Request record and saves item-level arrangements.
 * Converts synthesized MR-STAGE- IDs to permanent physical MR rows on first save.
 */
export async function updateMaterialRequest(targetMrId, updates, user = 'System', options = {}) {
  if (!updates || typeof updates !== 'object') {
    return { success: false, error: 'Request must include an "updates" object.' };
  }

  let realMrId = targetMrId;

  // Convert synthesized MR-STAGE- ID to real physical MR row on first save
  if (String(targetMrId).startsWith('MR-STAGE-')) {
    const orderId = targetMrId.replace('MR-STAGE-', '');
    const created = await createMaterialRequest(orderId, user);
    if (!created.success || !created.mrId) {
      return { success: false, error: created.error || 'Failed to create Material Request for order.' };
    }
    realMrId = created.mrId;
  }

  await ensureMaterialRequestColumns();

  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.MATERIAL_REQUESTS, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  let existingOrder = '';
  let existingItemArrangementRaw = '';

  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = rowToObject(dataRows[i], headerIndex);
    if (parseText(rowObj['Material Request ID']) === realMrId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Status']) || '';
      existingOrder = parseText(rowObj['Order ID']) || '';
      existingItemArrangementRaw = parseText(rowObj['Item Arrangement Data']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Material Request not found' };
  }

  const allowedFields = [
    'Required By Date', 'Admin Status', 'Admin Remark', 'Status',
    'Arranging From', 'Arrangement Order Number', 'Arrangement Order Date',
    'Delivery Under', 'Tracking ID', 'Estimated Time Arrival',
    'Details Completed', 'Required Qty', 'Available Qty', 'Short Qty',
    'Part No', 'Description', 'Department', 'Request Type', 'Priority', 'Approval Date',
    'Completed Date', 'Completed By',
  ];

  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  // Process Item Arrangement Data updates
  let currentArrangements = parseItemArrangementData(existingItemArrangementRaw);
  if (updates.itemArrangements && typeof updates.itemArrangements === 'object') {
    currentArrangements = {
      ...currentArrangements,
      ...updates.itemArrangements,
    };
    safeUpdates['Item Arrangement Data'] = JSON.stringify(currentArrangements);
  }

  if (options.markDetailsCompleted === true) {
    safeUpdates['Details Completed'] = 'Yes';
  } else if (options.markDetailsCompleted !== false && updates['Details Completed'] === undefined) {
    const hasProcurement = Boolean(
      parseText(safeUpdates['Arranging From']) ||
      parseText(safeUpdates['Arrangement Order Number']) ||
      parseText(safeUpdates['Arrangement Order Date']) ||
      parseText(safeUpdates['Tracking ID'])
    );
    if (hasProcurement) {
      safeUpdates['Details Completed'] = 'Yes';
    }
  }

  // Validate dates
  for (const field of MR_DATE_FIELDS) {
    if (field in safeUpdates) {
      const raw = safeUpdates[field];
      const text = parseText(raw);
      if (text === '') {
        safeUpdates[field] = '';
        continue;
      }
      if (normalizeExcelDate(raw) === null) {
        return { success: false, error: `Invalid date provided for ${field}.` };
      }
      safeUpdates[field] = text;
    }
  }

  for (const field of MR_TEXT_FIELDS) {
    if (field in safeUpdates) {
      safeUpdates[field] = parseText(safeUpdates[field]);
    }
  }

  // Derive status from item arrangements if not manually set to Completed/Cancelled
  if (!safeUpdates['Status'] && updates.itemArrangements && existingOrder) {
    try {
      const orderData = await getOrderWithItems(existingOrder, { fresh: false });
      const items = orderData?.items || [];
      const enriched = calculateItemArrangements(items, currentArrangements);
      const progress = calculateOverallMRProgress(enriched, oldStatus, orderData?.order?.orderStatus);
      safeUpdates['Status'] = progress.status;
    } catch (_) {}
  }

  if (Object.keys(safeUpdates).length === 0) {
    return { success: true, mrId: realMrId, updated: 0 };
  }

  await updateRow(
    SHEET_NAMES.MATERIAL_REQUESTS,
    rowIndex,
    safeUpdates,
    { expectedIdColumn: 'Material Request ID', expectedId: realMrId }
  );

  // Update ONLY explicitly submitted/arranged items in this MR to 'Order to Company' status when requested
  if (existingOrder && !options.skipOrderToCompanySync) {
    try {
      const orderData = await getOrderWithItems(existingOrder, { fresh: true });
      const items = orderData?.items || [];
      const submittedArrangements = updates.itemArrangements || currentArrangements || {};

      const hasProcurementDetails = Boolean(
        parseText(safeUpdates['Arranging From']) ||
        parseText(safeUpdates['Arrangement Order Number']) ||
        parseText(safeUpdates['Arrangement Order Date']) ||
        parseText(safeUpdates['Tracking ID']) ||
        safeUpdates['Details Completed'] === 'Yes'
      );

      const itemIdsToUpdate = items
        .filter((item) => {
          const itemKey = item.orderItemId || item.partNo;
          const arrData = submittedArrangements[itemKey] || submittedArrangements[item.orderItemId] || submittedArrangements[item.partNo];

          // Explicit item arrangement submitted in form
          if (arrData) {
            const arrQty = parseNumberOrZero(arrData.arrangedQty);
            if (arrQty > 0 || arrData.arranged === true || (parseText(arrData.remark) !== '' && parseText(arrData.remark) !== '—')) {
              return true;
            }
          }

          // If PO Number / Vendor Name / Procurement details submitted and item has shortage
          if (hasProcurementDetails && (item.shortQty > 0 || item.itemStatus === 'Material Required')) {
            if (!updates.itemArrangements || Object.keys(updates.itemArrangements).length === 0) {
              return true;
            }
          }

          return false;
        })
        .map((item) => item.orderItemId)
        .filter(Boolean);

      if (itemIdsToUpdate.length > 0) {
        await submitOrderItemsToCompany({
          orderId: existingOrder,
          itemIds: itemIdsToUpdate,
          user,
        });
      }

      // Recalculate stock reservations to preserve FIFO & keep stock statuses in sync
      await recalculateAllStockReservations({ forceFresh: true, user });
    } catch (err) {
      console.warn(`[updateMaterialRequest] Auto-submit items to Order to Company failed for order ${existingOrder}:`, err.message);
    }
  }

  const newStatus = safeUpdates['Status'] || oldStatus || '';
  logActivity({
    type: 'Material Request Updated',
    user,
    message: `Material Request ${realMrId} updated${existingOrder ? ` (Order ${existingOrder})` : ''}`,
    meta: {
      entityType: 'Material Requests',
      department: 'Orders',
      entityId: realMrId,
      orderId: existingOrder,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
      fieldsUpdated: Object.keys(safeUpdates).join(', '),
    },
  });

  return { success: true, mrId: realMrId, updated: Object.keys(safeUpdates).length };
}
