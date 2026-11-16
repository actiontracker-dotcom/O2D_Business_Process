import { readSheet, getRows, appendRows, updateRow, ensureColumns } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { getOrderWithItems } from '@/lib/orders/ordersService';
import { filterByMasterOrLegacyStatus } from '@/lib/orders/orderLifecycle';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';
import { triggerEmailNotification, EMAIL_EVENTS } from '@/lib/email/emailService';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Additive columns for order-level arrangement + delivery details and the
// form-completion flag. Added lazily and idempotently via ensureColumns —
// never reorders or rewrites existing columns.
const MR_NEW_COLUMNS = [
  'Arranging From', 'Arrangement Order Number', 'Arrangement Order Date',
  'Delivery Under', 'Tracking ID', 'Estimated Time Arrival',
  'Details Completed',
];
const MR_ARRANGEMENT_FIELDS = MR_NEW_COLUMNS;
const MR_DATE_FIELDS = ['Required By Date', 'Arrangement Order Date'];
const MR_TEXT_FIELDS = ['Arranging From', 'Arrangement Order Number', 'Delivery Under', 'Tracking ID', 'Estimated Time Arrival'];
// Legacy fallback: rows saved before the "Details Completed" flag existed can
// only be judged by whether any form field the MR edit writes was ever filled in.
const MR_COMPLETION_SOURCE_FIELDS = [
  'Required By Date', 'Admin Remark',
  'Arranging From', 'Arrangement Order Number', 'Arrangement Order Date',
  'Delivery Under', 'Tracking ID', 'Estimated Time Arrival',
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

/**
 * Completion state of the MR form/details (NOT an approval status).
 * - Explicit "Details Completed" flag wins when present.
 * - Legacy rows (flag empty/absent) fall back to: any previously-editable
 *   form field non-empty => the form was saved at some point => completed.
 *   Viewing never writes, so this can never flip state on its own.
 */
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
    // Form-completion state (drives red/green View) — never an approval status.
    detailsCompleted: isDetailsCompleted(row),
    // Common Order lifecycle resolved via Order ID — MR status is NOT the order lifecycle
    orderLifecycle: (lifecycleMap && orderId) ? (lifecycleMap.get(orderId) || undefined) : undefined,
    // Order-level MRs carry no single part; legacy part-level rows do.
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
  } catch (_) { /* ignore — customer name will show as — */ }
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
          status: 'Pending',
          procurementType: 'Purchase',
          arrangingFrom: '',
          arrangementOrderNumber: '',
          arrangementOrderDate: '',
          deliveryUnder: '',
          trackingId: '',
          estimatedTimeArrival: '',
          detailsCompleted: false,
          orderLifecycle: 'Material Required',
          isOrderLevel: true,
          items: targetItems.map((item) => ({
            orderItemId: parseText(item['Order Item ID']),
            partNo: parseText(item['Part No']),
            description: parseText(item['Description']),
            hsnCode: parseText(item['HSN Code']),
            uom: parseText(item['UOM']),
            requiredQty: parseNumber(item['Required Qty']) || parseNumber(item['Ordered Qty']) || 0,
            availableQty: parseNumber(item['Available Qty']) || 0,
            reservedQty: parseNumber(item['Reserved Qty']) || 0,
            shortQty: parseNumber(item['Short Qty']) || 0,
            fulfillmentType: parseText(item['Fulfillment Type']),
          })),
        });
      }
    }
  } catch (err) {
    console.warn('[materialRequests] Could not synthesize MRs from Orders:', err.message);
  }
  return result;
}

export async function getMaterialRequests({ status, orderId } = {}) {
  const [rows, { orderCustomerMap, lifecycleMap }] = await Promise.all([
    getRows(SHEET_NAMES.MATERIAL_REQUESTS),
    buildOrderCustomerMap(),
  ]);
  let list = rows.filter((r) => String(r['Material Request ID'] || '').trim() !== '');

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID']) === orderId);
  }

  let combined = list.map((row) => serializeMaterialRequest(row, orderCustomerMap, lifecycleMap));

  if (orderId) {
    combined = combined.filter((r) => r.orderId === orderId);
  }

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'material required' || wanted === 'pending') {
      combined = combined.filter((r) => {
        const st = (r.status || '').toLowerCase();
        const lc = (r.orderLifecycle || '').toLowerCase();
        const isPostInvoice = ['invoice', 'payment', 'dispatch', 'delivery', 'delivered', 'closed', 'cancelled'].includes(lc);
        return st !== 'cancelled' && st !== 'completed' && !isPostInvoice && (lc === 'material required' || (r.shortQty || 0) > 0);
      });
    } else if (wanted === 'all' || wanted === 'history') {
      // keep all
    } else {
      combined = combined.filter((r) => r.status.toLowerCase() === wanted || (r.orderLifecycle || '').toLowerCase() === wanted);
    }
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
 * Returns the full Material Request detail: the MR record itself plus the
 * related Order, its customer, and ALL of the order's items (the MR's material
 * table is always derived live from Order_Items — no duplicate item storage
 * and no second stock calculation system).
 */
export async function getMaterialRequest(mrId) {
  if (String(mrId || '').startsWith('MR-STAGE-')) {
    const orderId = mrId.replace('MR-STAGE-', '');
    try {
      const orderData = await getOrderWithItems(orderId, { fresh: false });
      if (orderData && orderData.order) {
        const { order, items, summary } = orderData;
        const shortItems = (items || []).filter((i) => (i.shortQty || 0) > 0);
        const targetItems = shortItems.length > 0 ? shortItems : (items || []);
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
          status: 'Pending',
          orderLifecycle: 'Material Required',
          order,
          items: targetItems,
          summary,
        };
      }
    } catch (_) { /* fallback */ }
  }

  const rows = await getRows(SHEET_NAMES.MATERIAL_REQUESTS);
  const row = rows.find((r) => parseText(r['Material Request ID']) === mrId);
  if (!row) return null;

  const orderId = parseText(row['Order ID']);
  let customerName = '—';
  let order = null;
  let items = [];
  let summary = null;

  if (orderId) {
    try {
      // Read-only MR detail view: use the existing read cache instead of
      // forcing a Google Sheets refresh on every page load.
      const orderData = await getOrderWithItems(orderId, { fresh: false });
      if (orderData) {
        order = orderData.order;
        items = orderData.items || [];
        summary = orderData.summary || null;
        customerName = orderData.order?.customerName || '—';
      }
    } catch (_) { /* keep MR readable even if the order lookup fails */ }
  }

  const serialized = serializeMaterialRequest(
    row,
    new Map(orderId ? [[orderId, customerName]] : []),
    new Map(orderId && order ? [[orderId, order.orderStatus]] : [])
  );
  return { ...serialized, customerName, order, items, summary };
}

/**
 * Finds an active (non-cancelled) Material Request for the given Order ID.
 * Returns the MR ID or '' — used for idempotent, order-level duplicate prevention.
 */
async function findActiveMRByOrder(orderId) {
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
export async function resolveMaterialRequestForOrder(orderId, user = 'System') {
  const activeMRId = await findActiveMRByOrder(orderId);
  if (!activeMRId) return { success: true, resolved: false };
  return await updateMaterialRequest(
    activeMRId,
    {
      Status: 'Completed',
      'Admin Remark': 'Auto-resolved: all required materials are now available in inventory.',
      'Details Completed': 'Yes',
    },
    user
  );
}

/**
 * Creates exactly ONE Material Request per Order (order-level).
 * - Validates the Order exists and actually has a material shortage
 *   (reuses the existing stock calculation stored on Order_Items).
 * - Idempotent: if an active MR already exists for this Order ID, no new MR is
 *   created; the existing MR ID is returned instead.
 * - Legacy part-level MR rows are never modified.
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

  // Terminal-order protection — never raise MR on Cancelled/Delivered/Closed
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

  const duplicateMRId = await findActiveMRByOrder(normalizedOrderId);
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
      user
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

  // Lazily append the arrangement columns (idempotent, additive) before writing.
  await ensureMaterialRequestColumns();

  const mrRow = {
    'Material Request ID': mrId,
    'Order ID': normalizedOrderId,
    // Order-level header row: no single part association.
    'Order Item ID': '',
    'Part No': partNoStr,
    'Description': descriptionStr,
    'Required Qty': totalRequired,
    'Available Qty': totalAvailable,
    'Short Qty': totalShort,
    'Required By Date': '',
    'Request Date': today,
    'Requested By': user,
    'Department': order.division || 'Orders',
    'Request Type': 'Purchase',
    'Priority': order.priority || 'Normal',
    'Admin Status': '',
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

  triggerEmailNotification({
    event: EMAIL_EVENTS.MATERIAL_REQUIRED,
    orderId: normalizedOrderId,
    recordData: {
      id: mrId,
      customerName: order.customerName || '—',
      orderDate: order.orderDate || '',
      totalOrderAmount: order.totalOrderAmount || 0,
      orderStatus: 'Material Required',
    },
    extraDetails: { user, recordId: mrId },
  });

  return {
    success: true,
    mrId,
    orderId: normalizedOrderId,
    shortQty: summary.totalShort,
    itemsCount: items.length,
  };
}

export async function updateMaterialRequest(mrId, updates, user = 'System') {
  if (!updates || typeof updates !== 'object') {
    return { success: false, error: 'Request must include an "updates" object.' };
  }

  const touchesArrangement = MR_ARRANGEMENT_FIELDS.some((field) => field in updates);
  if (touchesArrangement) {
    await ensureMaterialRequestColumns();
  }

  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.MATERIAL_REQUESTS, { forceRefresh: false });

  let rowIndex = -1;
  let oldStatus = '';
  let existingOrder = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = rowToObject(dataRows[i], headerIndex);
    if (parseText(rowObj['Material Request ID']) === mrId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Status']) || '';
      existingOrder = parseText(rowObj['Order ID']) || '';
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
    'Part No', 'Description',
  ];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  // Normalize the completion flag to a stable 'Yes' / 'No' cell value.
  if ('Details Completed' in safeUpdates) {
    const rawFlag = safeUpdates['Details Completed'];
    const truthy = rawFlag === true || /^(yes|true|1)$/i.test(String(rawFlag ?? '').trim());
    safeUpdates['Details Completed'] = truthy ? 'Yes' : 'No';
  }

  // Validate dates when provided (empty string = clear, allowed).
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

  if (Object.keys(safeUpdates).length === 0) {
    return { success: true, mrId, updated: 0 };
  }

  await updateRow(
    SHEET_NAMES.MATERIAL_REQUESTS,
    rowIndex,
    safeUpdates,
    { expectedIdColumn: 'Material Request ID', expectedId: mrId }
  );

  const newStatus = safeUpdates['Status'] || '';
  logActivity({
    type: 'Material Request Updated',
    user,
    message: `Material Request ${mrId} updated${existingOrder ? ` (Order ${existingOrder})` : ''}`,
    meta: {
      entityType: 'Material Requests',
      department: 'Orders',
      entityId: mrId,
      orderId: existingOrder,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
      fieldsUpdated: Object.keys(safeUpdates).join(', '),
    },
  });

  return { success: true, mrId, updated: Object.keys(safeUpdates).length };
}
