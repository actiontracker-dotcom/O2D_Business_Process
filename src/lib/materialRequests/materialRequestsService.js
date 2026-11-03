import { readSheet, getRows, appendRows, updateRow, ensureColumns } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { getOrderWithItems } from '@/lib/orders/ordersService';
import { filterByMasterOrLegacyStatus } from '@/lib/orders/orderLifecycle';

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
  headerIndex.forEach(({ colIndex, original }) => {
    rowObj[original] = rowArray[colIndex];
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
    const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS);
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

export async function getMaterialRequests({ status, orderId } = {}) {
  // Independent reads: Material_Requests and Orders touch different sheets and
  // neither depends on the other's result, so they are fetched concurrently.
  const [rows, { orderCustomerMap, lifecycleMap }] = await Promise.all([
    getRows(SHEET_NAMES.MATERIAL_REQUESTS),
    buildOrderCustomerMap(),
  ]);
  let list = rows.filter((r) => String(r['Material Request ID'] || '').trim() !== '');

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID']) === orderId);
  }

  if (status) {
    const wanted = parseText(status).trim();
    list = filterByMasterOrLegacyStatus(
      list,
      wanted,
      (row) => lifecycleMap.get(parseText(row['Order ID'])) || '',
      (row) => parseText(row['Status'])
    );
  }

  list.sort((a, b) => {
    const dateA = normalizeExcelDate(a['Request Date']) || '';
    const dateB = normalizeExcelDate(b['Request Date']) || '';
    return dateB.localeCompare(dateA);
  });

  return list.map((row) => serializeMaterialRequest(row, orderCustomerMap, lifecycleMap));
}

/**
 * Returns the full Material Request detail: the MR record itself plus the
 * related Order, its customer, and ALL of the order's items (the MR's material
 * table is always derived live from Order_Items — no duplicate item storage
 * and no second stock calculation system).
 */
export async function getMaterialRequest(mrId) {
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
  const { dataRows, headerIndex } = await readSheet(SHEET_NAMES.MATERIAL_REQUESTS, { forceRefresh: true });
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
 * Creates exactly ONE Material Request per Order (order-level).
 * - Validates the Order exists and actually has a material shortage
 *   (reuses the existing stock calculation stored on Order_Items).
 * - Idempotent: if an active MR already exists for this Order ID, no new MR is
 *   created; the existing MR ID is returned instead.
 * - Legacy part-level MR rows are never modified.
 */
export async function createMaterialRequest(orderId, user = 'System') {
  const today = todaySheetDate();
  const normalizedOrderId = parseText(orderId);

  if (!normalizedOrderId) {
    return { success: false, error: 'orderId is required.' };
  }

  // Reuse the existing order/stock logic — never a second shortage system.
  let orderData = null;
  try {
    orderData = await getOrderWithItems(normalizedOrderId);
  } catch (_) {
    orderData = null;
  }

  if (!orderData || !orderData.order) {
    return { success: false, error: 'Order not found.' };
  }

  const { order, items, summary } = orderData;

  // Terminal-order protection — never raise MR on Cancelled/Delivered/Closed
  if (['Cancelled', 'Delivered', 'Closed'].includes(order.orderStatus)) {
    return { success: false, error: `Order is ${order.orderStatus} — cannot create a Material Request.` };
  }

  if (!items || items.length === 0) {
    return { success: false, error: 'Order has no items. Nothing to request.' };
  }

  if (!summary || !summary.hasShortage) {
    return {
      success: false,
      error: 'No material shortage for this order — a Material Request is not required.',
    };
  }

  const duplicateMRId = await findActiveMRByOrder(normalizedOrderId);
  if (duplicateMRId) {
    return {
      success: false,
      error: `Material Request already exists: ${duplicateMRId}`,
      existingMRId: duplicateMRId,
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
    'Part No': '',
    'Description': '',
    'Required Qty': summary.totalRequired || 0,
    'Available Qty': summary.totalAvailable || 0,
    'Short Qty': summary.totalShort || 0,
    'Required By Date': '',
    'Request Date': today,
    'Requested By': user,
    'Department': '',
    'Request Type': '',
    'Priority': '',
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

  const shortItems = items.filter((i) => (i.shortQty || 0) > 0).length;
  logActivity({
    type: 'Material Request Created',
    user,
    message: `Material Request ${mrId} created for Order ${normalizedOrderId} (Customer: ${order.customerName || '—'}, ${items.length} item(s), ${shortItems} short, total short ${summary.totalShort})`,
    meta: {
      entityType: 'Material Requests',
      department: 'Orders',
      entityId: mrId,
      orderId: normalizedOrderId,
      totalShort: summary.totalShort,
      itemsCount: items.length,
    },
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

  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.MATERIAL_REQUESTS, { forceRefresh: true });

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
    'Details Completed',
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
