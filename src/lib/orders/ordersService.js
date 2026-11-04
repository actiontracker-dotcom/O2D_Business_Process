import { readSheet, getRows, appendRows, updateRow, updateRows, ensureColumns } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import {
  parseNumber, parseNumberOrZero, parseText, normalizeExcelDate,
} from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { loadInventory, findByPartNo } from '@/lib/inventory/inventoryService';
import { queueNotificationEvent } from '@/lib/notifications/notificationService';
import {
  LIFECYCLE, normalizeLifecycle, isTerminal, isStockCheckProtected,
  assertTransition, lifecycleAfterDelivery, stageForStatus,
} from '@/lib/orders/orderLifecycle';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';
import { createMaterialRequest, resolveMaterialRequestForOrder } from '@/lib/materialRequests/materialRequestsService';

// Additive fulfillment-tracking columns on Order_Items (partial batches).
// Never reorders or rewrites existing columns — see ensureColumns.
const ORDER_ITEM_FULFILLMENT_COLUMNS = ['Invoiced Qty', 'Dispatched Qty', 'Delivered Qty'];

async function ensureOrderItemFulfillmentColumns() {
  try {
    await ensureColumns(SHEET_NAMES.ORDER_ITEMS, ORDER_ITEM_FULFILLMENT_COLUMNS);
  } catch (err) {
    console.warn('[orders] Could not ensure fulfillment columns:', err.message);
  }
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// In-process mutex so concurrent sync requests never double-create an order
// (the Google Sheets duplicate check is read-then-write, so it needs to be
// serialized at the application level too).
let syncQueue = Promise.resolve();

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

/** Converts an ISO date (YYYY-MM-DD) to the sheet's display format (d-MMM-yy). */
function isoToSheetDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d || m < 1 || m > 12) return '';
  return `${d}-${MONTH_NAMES[m - 1]}-${String(y).slice(2)}`;
}

/** Finds the column descriptor for a normalized header, or undefined. */
function columnFor(headerIndex, baseNormalized) {
  return headerIndex.find((h) => h.baseNormalized === baseNormalized);
}

function cell(rowArray, col) {
  return col ? rowArray[col.colIndex] : undefined;
}

function numOrBlank(value) {
  const n = parseNumber(value);
  return n === null ? '' : n;
}

/** Stable order key used for duplicate detection: Quotation No + Order Number. */
function orderKey(quotationNo, orderNumber) {
  return `${String(quotationNo || '').trim()}::${String(orderNumber || '').trim()}`;
}

/**
 * Reads all Order_Items once and groups them by Order ID.
 * Returns Map<orderId, { items: Array, sumBasic: number, sumGst: number, sumTotal: number }>
 */
async function getAllOrderItemsGrouped() {
  const rows = await getRows(SHEET_NAMES.ORDER_ITEMS);
  const grouped = new Map();
  for (const row of rows) {
    const oid = parseText(row['Order ID']);
    if (!oid) continue;
    if (!grouped.has(oid)) grouped.set(oid, []);
    grouped.get(oid).push(row);
  }
  const sums = new Map();
  for (const [oid, items] of grouped) {
    let sumBasic = 0;
    let sumGst = 0;
    let sumTotal = 0;
    for (const item of items) {
      let b = parseNumberOrZero(item['Basic Amount']);
      const qty = parseNumberOrZero(item['Ordered Qty']) || parseNumberOrZero(item['Required Qty']);
      const price = parseNumberOrZero(item['Unit Price']);
      if (b <= 0 && qty > 0 && price > 0) {
        b = qty * price;
      }

      let g = parseNumberOrZero(item['GST Amount']);
      const gstRate = parseNumberOrZero(item['GST Rate']);
      if (g <= 0 && b > 0 && gstRate > 0) {
        g = (b * gstRate) / 100;
      }

      let t = parseNumberOrZero(item['Total Amount']);
      if (t <= 0) {
        t = b + g;
      }

      sumBasic += b;
      sumGst += g;
      sumTotal += t;
    }
    sums.set(oid, { items, sumBasic, sumGst, sumTotal });
  }
  return sums;
}

/**
 * Reads all orders from the "Orders" tab, newest first by Order Date.
 * Rows without an Order ID are ignored (they are not real records).
 *
 * For orders with a blank/zero Order Value, the value is calculated from
 * Order_Items (sum of Basic Amount) and persisted back to the sheet so
 * future reads are efficient.
 */
export async function getOrders({ status } = {}) {
  const { list, totalShortFor } = await queryOrders({ status });
  return list.map((row) => {
    const order = serializeOrder(row);
    const totalShort = totalShortFor(row);
    return { ...order, totalShort, hasShortage: totalShort > 0 };
  });
}

export async function getOrdersPage({ status, search, customer, salesPerson, division, orderStatus, priority, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const { list, totalShortFor } = await queryOrders({ status });
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  // Apply search + date filters on the status-filtered list. Filtering happens
  // before pagination so only matching records are counted and sliced.
  const filtered = list.filter((row) => {
    if (search) {
      const term = String(search).trim().toLowerCase();
      if (term) {
        const searchable = [
          parseText(row['Order ID']),
          parseText(row['Order Number']),
          parseText(row['Customer Name']),
          parseText(row['Customer ID']),
          parseText(row['Sales Person']),
          parseText(row['Quotation No']),
          parseText(row['Division']),
          parseText(row['Order Remark']),
        ]
          .join(' ')
          .toLowerCase();
        if (!searchable.includes(term)) return false;
      }
    }

    if (customer) {
      const term = String(customer).trim().toLowerCase();
      if (term) {
        const name = String(parseText(row['Customer Name']) || '').toLowerCase();
        const id = String(parseText(row['Customer ID']) || '').toLowerCase();
        if (!name.includes(term) && !id.includes(term)) {
          return false;
        }
      }
    }

    if (salesPerson && parseText(row['Sales Person']) !== salesPerson) {
      return false;
    }

    if (division && parseText(row['Division']) !== division) {
      return false;
    }

    if (orderStatus && parseText(row['Order Status']).trim().toLowerCase() !== orderStatus.trim().toLowerCase()) {
      return false;
    }

    if (priority && parseText(row['Priority']) !== priority) {
      return false;
    }

    if (!isDateInRange(row['Order Date'] || row['Created Date'], dateFrom, dateTo)) {
      return false;
    }

    return true;
  });

  const total = filtered.length;
  const safeLimit = Math.min(Math.max(Number.parseInt(limit ?? 20, 10) || 20, 1), 100);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(Number.parseInt(page ?? 1, 10) || 1, 1), totalPages);
  const start = (safePage - 1) * safeLimit;
  const data = filtered.slice(start, start + safeLimit).map((row) => {
    const order = serializeOrder(row);
    const totalShort = totalShortFor(row);
    return { ...order, totalShort, hasShortage: totalShort > 0 };
  });

  // Extract filter options from the list
  const customers = [...new Set(list.map((row) => parseText(row['Customer Name'])).filter(Boolean))];
  const divisions = [...new Set(list.map((row) => parseText(row['Division'])).filter(Boolean))];
  const salesPersons = [...new Set(list.map((row) => parseText(row['Sales Person'])).filter(Boolean))];
  const priorities = [...new Set(list.map((row) => parseText(row['Priority'])).filter(Boolean))];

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
      divisions,
      salesPersons,
      priorities,
    },
  };
}

async function queryOrders({ status } = {}) {
  // Independent reads: Orders and Order_Items are separate sheets and neither
  // result is needed to issue the other read.
  const [rows, itemSums] = await Promise.all([
    getRows(SHEET_NAMES.ORDERS),
    getAllOrderItemsGrouped(),
  ]);
  let list = rows.filter((r) => String(r['Order ID'] || '').trim() !== '');

  // itemSums (Order_Items) is used for value back-fill AND shortage totals
  // (totalShort drives the Material Required filter on /orders).
  const totalShortFor = (row) => {
    const data = itemSums.get(parseText(row['Order ID']));
    if (!data) return 0;
    let total = 0;
    for (const item of data.items) total += parseNumberOrZero(item['Short Qty']);
    return total;
  };

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'active orders' || wanted === 'orders' || wanted === 'processing') {
      list = list.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return st === 'processing' || st === 'material available' || st === 'won';
      });
    } else if (wanted === 'all' || wanted === 'all orders' || wanted === 'history') {
      // Return all orders for historical view
    } else if (wanted === 'material required' || wanted === 'mr') {
      list = list.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return st === 'material required' || totalShortFor(row) > 0;
      });
    } else if (wanted === 'ready') {
      list = list.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return (st === 'processing' || st === 'material available' || st === 'won') && totalShortFor(row) === 0;
      });
    } else if (wanted === 'completed') {
      list = list.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return st === 'delivered' || st === 'closed' || st === 'completed';
      });
    } else {
      list = list.filter((row) => parseText(row['Order Status']).trim().toLowerCase() === wanted);
    }
  } else {
    // Default active view: return active processing orders
    list = list.filter((row) => {
      const st = parseText(row['Order Status']).trim().toLowerCase();
      return st === 'processing' || st === 'material available' || st === 'won';
    });
  }

  list.sort((a, b) => {
    const dateCmp = String(b['Order Date'] || '').localeCompare(String(a['Order Date'] || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b['Created Date'] || '').localeCompare(String(a['Created Date'] || ''));
  });

  // Orders with a missing/zero Order Value are computed from their items and
  // patched IN MEMORY so this (read) path still returns correct totals —
  // but it NEVER writes to the sheet. GET requests must stay read-only: the
  // persistence/repair of these values happens explicitly in the controlled
  // sync flow via repairOrderValues() (POST /api/orders/sync).
  const ordersNeedingValue = list.filter((r) => {
    const existing = parseNumber(r['Order Value']) || parseNumber(r['Total Order Amount']);
    return existing === null || existing === 0;
  });

  for (const row of ordersNeedingValue) {
    const oid = parseText(row['Order ID']);
    const data = itemSums.get(oid);
    if (!data) continue;

    const computedBasic = data.sumBasic > 0 ? data.sumBasic : data.sumTotal;
    const computedTotal = data.sumTotal > 0 ? data.sumTotal : data.sumBasic;
    if (computedBasic <= 0 && computedTotal <= 0) continue;

    // Patch the in-memory row so serializeOrder sees the calculated value.
    row['Order Value'] = computedBasic;
    row['GST Amount'] = data.sumGst;
    row['Total Order Amount'] = computedTotal;
  }

  return { list, totalShortFor };
}

/**
 * Repairs (back-fills) Order Value / GST Amount / Total Order Amount for
 * orders whose Order Value is missing or zero, calculating them from that
 * order's Order_Items exactly like the historical read-path back-fill did
 * (sum of Basic Amount / GST Amount / Total Amount — no invented values).
 *
 * This is an explicit maintenance operation, invoked from the controlled
 * synchronization flow (POST /api/orders/sync) — never from a GET path.
 * All rows are verified by Order ID and applied in ONE batched write.
 * Best-effort by design: a repair failure must never fail the sync itself.
 */
export async function repairOrderValues() {
  const [rows, itemSums] = await Promise.all([
    getRows(SHEET_NAMES.ORDERS),
    getAllOrderItemsGrouped(),
  ]);

  const targets = [];
  for (const row of rows) {
    const orderId = parseText(row['Order ID']);
    if (!orderId) continue;
    const existing = parseNumber(row['Order Value']);
    if (existing !== null && existing !== 0) continue; // already correct — untouched
    const data = itemSums.get(orderId);
    if (!data || data.sumBasic <= 0) continue; // cannot compute — never invent

    targets.push({
      rowIndex: row.__rowIndex,
      expectedId: orderId,
      values: {
        'Order Value': data.sumBasic,
        'GST Amount': data.sumGst,
        'Total Order Amount': data.sumTotal,
      },
    });
  }

  if (targets.length === 0) return { repaired: 0 };

  await updateRows(SHEET_NAMES.ORDERS, targets, { expectedIdColumn: 'Order ID' });
  return { repaired: targets.length };
}

export function serializeOrder(row) {
  const orderNumber = parseText(row['Order Number']) || parseText(row['Customer PO No']) || parseText(row['Order ID']) || '';
  const rawOrderVal = parseNumber(row['Order Value']);
  const rawTotalVal = parseNumber(row['Total Order Amount']);
  const orderValue = (rawOrderVal !== null && rawOrderVal > 0)
    ? rawOrderVal
    : (rawTotalVal !== null && rawTotalVal > 0)
      ? rawTotalVal
      : (rawOrderVal !== null ? rawOrderVal : rawTotalVal);

  const totalOrderAmount = (rawTotalVal !== null && rawTotalVal > 0)
    ? rawTotalVal
    : (rawOrderVal !== null && rawOrderVal > 0)
      ? rawOrderVal
      : (rawTotalVal !== null ? rawTotalVal : rawOrderVal);

  return {
    orderId: parseText(row['Order ID']),
    quotationNo: parseText(row['Quotation No']),
    orderNumber,
    customerId: parseText(row['Customer ID']),
    customerName: parseText(row['Customer Name']),
    orderDate: normalizeExcelDate(row['Order Date']) || parseText(row['Order Date']) || '',
    orderReceivedDate: normalizeExcelDate(row['Order Received Date']) || parseText(row['Order Received Date']) || '',
    customerPoNo: parseText(row['Customer PO No']),
    customerPoDate: normalizeExcelDate(row['Customer PO Date']) || parseText(row['Customer PO Date']) || '',
    salesPerson: parseText(row['Sales Person']),
    division: parseText(row['Division']),
    sourceOfEnquiry: parseText(row['Source Of Enquiry']),
    paymentTerms: parseText(row['Payment Terms']),
    termsOfDelivery: parseText(row['Terms Of Delivery']),
    orderValue,
    gstAmount: parseNumber(row['GST Amount']),
    totalOrderAmount,
    orderStatus: normalizeLifecycle(parseText(row['Order Status'])),
    // Derived from the master status — never read as a second vocabulary.
    currentStage: stageForStatus(parseText(row['Order Status'])),
    priority: parseText(row['Priority']),
    expectedDeliveryDate: normalizeExcelDate(row['Expected Delivery Date']) || parseText(row['Expected Delivery Date']) || '',
    orderRemark: parseText(row['Order Remark']),
    createdBy: parseText(row['Created By']),
    createdDate: parseText(row['Created Date']),
  };
}

/**
 * The Customers -> Orders pipeline:
 *   1. Read all Customers rows whose Order Status = "Won".
 *   2. Group those rows by (Quotation No + Order Number) — a won customer order
 *      spans multiple line rows, so the group becomes one Order.
 *   3. Skip groups that already exist in the "Orders" tab (idempotent, no
 *      duplicate Orders/Order_Items are ever created).
 *   4. Create one Orders record per new group and one Order_Items record per
 *      line, mapping fields strictly by header name (never column index).
 * Fields without a Customers source get safe defaults; no data is invented.
 *
 * Returns { ordersCreated, itemsCreated, skipped, orderIds, errors }.
 */
export async function syncWonCustomerOrders() {
  const run = syncQueue.then(() => doSyncWonCustomerOrders());
  syncQueue = run.catch(() => {});
  return run;
}

async function doSyncWonCustomerOrders() {
  const result = await runWonCustomerSync();

  // Explicit maintenance step of the controlled sync flow (best-effort):
  // back-fill missing Order Values computed from Order_Items — the same
  // calculation the historical read-path back-fill persisted, now reachable
  // only through this explicit action (never from a GET request). A repair
  // failure must never fail the sync itself.
  try {
    const repair = await repairOrderValues();
    result.valuesRepaired = repair.repaired;
  } catch (err) {
    console.warn('[orders] Order Value repair failed:', err.message);
    result.valuesRepaired = 0;
  }

  return result;
}

async function runWonCustomerSync() {
  const customers = await readSheet(SHEET_NAMES.CUSTOMERS, { forceRefresh: true });
  const cIdx = customers.headerIndex;

  const c = (rowArray, base) => cell(rowArray, columnFor(cIdx, base));

  // 1. Collect won customer rows and group them by Quotation No + Order Number.
  const groups = new Map();
  for (const row of customers.dataRows) {
    const statusValue = c(row, 'order status');
    if (parseText(statusValue).toLowerCase() !== 'won') continue;

    const quotationNo = parseText(c(row, 'quotation no'));
    const orderNumber = parseText(c(row, 'order number'));
    if (!quotationNo && !orderNumber) continue; // cannot identify the order

    const key = orderKey(quotationNo, orderNumber);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        quotationNo,
        orderNumber,
        customerName: parseText(c(row, 'customer name')),
        orderReceivedDate: normalizeExcelDate(c(row, 'order received date')),
        salesPerson: parseText(c(row, 'quotation followup by')) || parseText(c(row, 'sales person')),
        division: parseText(c(row, 'division')),
        sourceOfEnquiry: parseText(c(row, 'source of enquiry')),
        paymentTerms: parseText(c(row, 'payment terms')),
        termsOfDelivery: parseText(c(row, 'terms of delivery')),
        items: [],
      });
    }
    groups.get(key).items.push(row);
  }

  if (groups.size === 0) {
    return { ordersCreated: 0, itemsCreated: 0, skipped: 0, orderIds: [], errors: [] };
  }

  // 2. Load existing Orders (fresh read) so duplicates are never re-created.
  let existingOrderIds = [];
  const existingKeys = new Set();
  try {
    const { dataRows, headerIndex } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });
    const quCol = columnFor(headerIndex, 'quotation no');
    const onCol = columnFor(headerIndex, 'order number');
    const idCol = columnFor(headerIndex, 'order id');
    for (const row of dataRows) {
      existingKeys.add(orderKey(cell(row, quCol), cell(row, onCol)));
      const id = idCol ? parseText(row[idCol.colIndex]) : '';
      if (id) existingOrderIds.push(id);
    }
  } catch (err) {
    // A missing/empty Orders tab means "nothing exists yet" — appends will
    // surface a concrete error if the tab truly has no header row to write to.
    console.warn('[orders] Could not read existing Orders for duplicate check:', err.message);
  }

  let skipped = 0;
  const newGroups = [];
  for (const group of groups.values()) {
    if (existingKeys.has(group.key)) {
      skipped += 1;
      continue;
    }
    newGroups.push(group);
  }

  if (newGroups.length === 0) {
    return { ordersCreated: 0, itemsCreated: 0, skipped, orderIds: [], errors: [] };
  }

  // 3. Load existing Order_Item IDs so generated item IDs never collide.
  let existingItemIds = [];
  try {
    const { dataRows, headerIndex } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });
    const idCol = columnFor(headerIndex, 'order item id');
    for (const row of dataRows) {
      const id = idCol ? parseText(row[idCol.colIndex]) : '';
      if (id) existingItemIds.push(id);
    }
  } catch (err) {
    console.warn('[orders] Could not read existing Order_Items for ID generation:', err.message);
  }

  // 4. Build the new Orders + Order_Items records.
  const orderIdsGenerated = [...existingOrderIds];
  const itemIdsGenerated = [...existingItemIds];

  const orderRows = [];
  const itemRows = [];
  const createdOrderIds = [];
  const errors = [];
  const today = todaySheetDate();

  for (const group of newGroups) {
    const orderId = await generateId(SHEET_NAMES.ORDERS, orderIdsGenerated);
    orderIdsGenerated.push(orderId);

    let orderValue = 0;
    let gstAmount = 0;
    let totalAmount = 0;

    // Deduplicate items by Part No within this group — merge quantities
    const seenParts = new Map();

    for (const line of group.items) {
      orderValue += parseNumberOrZero(c(line, 'basic total amount'));
      gstAmount += parseNumberOrZero(c(line, 'gst amount'));
      totalAmount += parseNumberOrZero(c(line, 'total amount'));

      const orderedQty = numOrBlank(c(line, 'quantity'));
      const productQuantity = orderedQty === '' ? 0 : orderedQty;
      const partNo = parseText(c(line, 'part number'));
      const partKey = partNo.trim().toLowerCase();

      if (partKey && seenParts.has(partKey)) {
        // Merge: add quantity to existing item
        const existing = seenParts.get(partKey);
        existing._mergedQty += productQuantity;
        existing._mergedBasic += parseNumberOrZero(c(line, 'sub amount'));
        existing._mergedGst += parseNumberOrZero(c(line, 'gst amount'));
        existing._mergedTotal += parseNumberOrZero(c(line, 'total amount'));
        continue;
      }

      const itemId = await generateId(SHEET_NAMES.ORDER_ITEMS, itemIdsGenerated);
      itemIdsGenerated.push(itemId);

      const itemRow = {
        'Order Item ID': itemId,
        'Order ID': orderId,
        'Customer ID': '',
        'Part No': partNo,
        'Description': parseText(c(line, 'part descriptions')),
        'HSN Code': parseText(c(line, 'hsn code')),
        'UOM': parseText(c(line, 'uom')),
        'Ordered Qty': productQuantity,
        'Unit Price': numOrBlank(c(line, 'unit price')),
        'Discount': numOrBlank(c(line, 'disc.')),
        'Other Rate': numOrBlank(c(line, 'other rate')),
        'GST Rate': numOrBlank(c(line, 'gst rate')),
        'Basic Amount': parseNumberOrZero(c(line, 'sub amount')),
        'GST Amount': parseNumberOrZero(c(line, 'gst amount')),
        'Total Amount': parseNumberOrZero(c(line, 'total amount')),
        'Availability': parseText(c(line, 'availability')),
        'Required Qty': productQuantity,
        'Available Qty': 0,
        'Reserved Qty': 0,
        'Short Qty': 0,
        'Fulfillment Type': '',
        'Item Status': 'Pending',
        'Expected Date': '',
        'Remark': '',
        _mergedQty: productQuantity,
        _mergedBasic: parseNumberOrZero(c(line, 'sub amount')),
        _mergedGst: parseNumberOrZero(c(line, 'gst amount')),
        _mergedTotal: parseNumberOrZero(c(line, 'total amount')),
      };

      seenParts.set(partKey, itemRow);
      itemRows.push(itemRow);
    }

    // Apply merged quantities back to items
    for (const item of seenParts.values()) {
      item['Ordered Qty'] = item._mergedQty;
      item['Required Qty'] = item._mergedQty;
      item['Basic Amount'] = item._mergedBasic;
      item['GST Amount'] = item._mergedGst;
      item['Total Amount'] = item._mergedTotal;
      delete item._mergedQty;
      delete item._mergedBasic;
      delete item._mergedGst;
      delete item._mergedTotal;
    }

    orderRows.push({
      'Order ID': orderId,
      'Quotation No': group.quotationNo,
      'Order Number': group.orderNumber,
      'Customer ID': '',
      'Customer Name': group.customerName,
      'Order Date': today,
      'Order Received Date': isoToSheetDate(group.orderReceivedDate),
      'Customer PO No': '',
      'Customer PO Date': '',
      'Sales Person': group.salesPerson,
      'Division': group.division,
      'Source Of Enquiry': group.sourceOfEnquiry,
      'Payment Terms': group.paymentTerms,
      'Terms Of Delivery': group.termsOfDelivery,
      'Order Value': orderValue,
      'GST Amount': gstAmount,
      'Total Order Amount': totalAmount,
      // Won deals come from Customers (Order Status = Won), but the O2D
      // operational status starts as Processing. Material Required accepts
      // (Won OR Processing) + shortage during the transition.
      'Order Status': 'Processing',
      'Current Stage': stageForStatus('Processing'),
      'Priority': '',
      'Expected Delivery Date': '',
      'Order Remark': 'Created automatically from Customers (Order Status = Won)',
      'Created By': 'System Sync',
      'Created Date': today,
      'Updated By': '',
      'Updated Date': '',
    });
    createdOrderIds.push(orderId);
  }

  // 5. Append Orders first, then Order_Items (both purely additive).
  if (orderRows.length > 0) {
    await appendRows(SHEET_NAMES.ORDERS, orderRows);
  }
  if (itemRows.length > 0) {
    await appendRows(SHEET_NAMES.ORDER_ITEMS, itemRows);
  }

  // 6. Auto stock check each new order → goes directly to Processing (no New phase)
  for (const orderId of createdOrderIds) {
    try {
      await checkOrderStock(orderId, 'System Sync');
    } catch (err) {
      console.warn(`[orders] Auto stock check failed for ${orderId}:`, err.message);
    }

    queueNotificationEvent({
      orderId,
      eventType: 'ORDER_CREATED',
      previousStatus: '',
      newStatus: 'Processing',
      user: 'System Sync',
    }).catch((err) => {
      console.warn(`[orders] Failed to queue ORDER_CREATED notification for ${orderId}:`, err.message);
    });
  }

  logActivity({
    type: 'Orders Synced',
    user: 'System Sync',
    message: `Created ${orderRows.length} order(s) and ${itemRows.length} item(s) from Customers (Order Status = Won)`,
    meta: { entityType: 'Orders', department: 'Orders' },
  });

  return {
    ordersCreated: orderRows.length,
    itemsCreated: itemRows.length,
    skipped,
    orderIds: createdOrderIds,
    errors,
  };
}

/**
 * Gets all order items for a given order ID.
 * @param {boolean} fresh - true (default) bypasses the read cache and forces a
 *   Google Sheets re-read. Callers that are about to WRITE use the default so
 *   they never act on stale rows; pure read paths pass { fresh: false } to be
 *   served from the existing read cache (see googleSheetsService).
 */
export async function getOrderItems(orderId, { fresh = true } = {}) {
  const { headerRow, headerIndex, dataRows } = await readSheet(
    SHEET_NAMES.ORDER_ITEMS,
    { forceRefresh: fresh }
  );
  const results = [];
  dataRows.forEach((rowArray, idx) => {
    const obj = { __rowIndex: idx };
    headerIndex.forEach(({ colIndex, original }) => {
      const cell = rowArray[colIndex];
      if (cell === undefined || cell === null || cell === '') return;
      if (obj[original] === undefined || String(obj[original]).trim() === '') {
        obj[original] = cell;
      }
    });
    if (parseText(obj['Order ID']) === orderId) {
      results.push(serializeOrderItem(obj));
    }
  });
  return results;
}

function serializeOrderItem(row) {
  return {
    orderItemId: parseText(row['Order Item ID']),
    orderId: parseText(row['Order ID']),
    customerId: parseText(row['Customer ID']),
    partNo: parseText(row['Part No']),
    description: parseText(row['Description']),
    hsnCode: parseText(row['HSN Code']),
    uom: parseText(row['UOM']),
    orderedQty: parseNumber(row['Ordered Qty']),
    unitPrice: parseNumber(row['Unit Price']),
    discount: parseNumber(row['Discount']),
    otherRate: parseNumber(row['Other Rate']),
    gstRate: parseNumber(row['GST Rate']),
    basicAmount: parseNumber(row['Basic Amount']),
    gstAmount: parseNumber(row['GST Amount']),
    totalAmount: parseNumber(row['Total Amount']),
    availability: parseText(row['Availability']),
    requiredQty: parseNumber(row['Required Qty']) || parseNumber(row['Ordered Qty']),
    availableQty: parseNumber(row['Available Qty']),
    reservedQty: parseNumber(row['Reserved Qty']),
    shortQty: parseNumber(row['Short Qty']),
    fulfillmentType: parseText(row['Fulfillment Type']),
    itemStatus: parseText(row['Item Status']),
    expectedDate: parseText(row['Expected Date']),
    remark: parseText(row['Remark']),
    invoicedQty: parseNumber(row['Invoiced Qty']) || 0,
    dispatchedQty: parseNumber(row['Dispatched Qty']) || 0,
    deliveredQty: parseNumber(row['Delivered Qty']) || 0,
    __rowIndex: row.__rowIndex,
  };
}

/**
 * Checks stock for all items in an order by looking up inventory.
 * Updates Order_Items with Available Qty, Reserved Qty, Short Qty, Fulfillment Type, Item Status.
 * Updates Order with Order Status and Current Stage.
 * Returns { orderId, itemsChecked, itemsUpdated, orderUpdated, stageChanged, errors }
 */
export async function checkOrderStock(orderId, user = 'System') {
  const today = todaySheetDate();

  // 1. Load order items
  const orderItems = await getOrderItems(orderId);
  if (orderItems.length === 0) {
    return { orderId, itemsChecked: 0, itemsUpdated: 0, orderUpdated: false, stageChanged: false, errors: ['Order has no items'] };
  }

  // 2. Load inventory (uses cached data from inventoryService)
  const { records: inventoryRecords } = await loadInventory();

  // Build a map for quick lookup: partNo (trimmed, case-insensitive) -> totalQty
  const inventoryMap = new Map();
  for (const record of inventoryRecords) {
    if (record.hasPartNo) {
      const key = record.partNo.trim().toLowerCase();
      if (!inventoryMap.has(key)) {
        inventoryMap.set(key, record.calc.totalQty);
      }
    }
  }

  // 3. Check each order item against inventory
  const itemUpdates = [];
  let allItemsFullyAvailable = true;
  let anyItemPartiallyAvailable = false;
  const errors = [];

  for (const item of orderItems) {
    const requiredQty = item.requiredQty || item.orderedQty || 0;
    const partNo = item.partNo ? item.partNo.trim() : '';
    const partNoKey = partNo.toLowerCase();

    let availableQty = 0;
    if (partNo && inventoryMap.has(partNoKey)) {
      availableQty = inventoryMap.get(partNoKey);
    }

    const reservedQty = Math.min(requiredQty, availableQty);
    const shortQty = Math.max(requiredQty - availableQty, 0);

    let fulfillmentType = '';
    let itemStatus = '';

    if (shortQty === 0) {
      fulfillmentType = 'Full Stock';
      itemStatus = 'Ready';
    } else if (availableQty > 0) {
      fulfillmentType = 'Partial Stock';
      itemStatus = 'Material Required';
      anyItemPartiallyAvailable = true;
      allItemsFullyAvailable = false;
    } else {
      fulfillmentType = 'Material Required';
      itemStatus = 'Material Required';
      allItemsFullyAvailable = false;
    }

    // Only update if values have changed (idempotency)
    const hasChanged =
      item.availableQty !== availableQty ||
      item.reservedQty !== reservedQty ||
      item.shortQty !== shortQty ||
      item.fulfillmentType !== fulfillmentType ||
      item.itemStatus !== itemStatus;

    if (hasChanged) {
      itemUpdates.push({
        rowIndex: item.__rowIndex,
        values: {
          'Available Qty': availableQty,
          'Reserved Qty': reservedQty,
          'Short Qty': shortQty,
          'Fulfillment Type': fulfillmentType,
          'Item Status': itemStatus,
        },
      });
    }
  }

  // 4. Write item updates to sheet — ONE fresh verification read + ONE batched
  // write for the whole order (instead of a full sheet re-read per item).
  let itemsUpdated = 0;
  if (itemUpdates.length > 0) {
    const itemsById = new Map(orderItems.map((item) => [item.orderItemId, item]));
    const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });
    const idCol = headerIndex.find((h) => h.baseNormalized === 'order item id');
    const verified = [];
    for (const update of itemUpdates) {
      // Verify the row still matches the expected Order Item ID before updating
      if (idCol) {
        const currentId = parseText(dataRows[update.rowIndex]?.[idCol.colIndex] ?? '');
        const expectedItem = itemsById.get(currentId);
        if (currentId && expectedItem) {
          // expectedId makes the batch re-verify the exact item at write time.
          verified.push({ rowIndex: update.rowIndex, values: update.values, expectedId: currentId });
        }
      }
    }
    if (verified.length > 0) {
      const batch = await updateRows(SHEET_NAMES.ORDER_ITEMS, verified, { expectedIdColumn: 'Order Item ID' });
      itemsUpdated = batch.rowsUpdated;
    }
  }

  // 5. Load current order row, then determine stage — NEVER rewrite lifecycle
  // for protected statuses (Cancelled/Delivered/Closed and post-invoice stages).
  // Stock check only manages the pre-invoice stock decision segment.
  let orderUpdated = false;
  const { headerRow: orderHeaderRow, headerIndex: orderHeaderIndex, dataRows: orderDataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });
  let orderRowIndex = -1;
  let currentStatus = LIFECYCLE.PROCESSING;
  let currentStage = 'Order Received';
  for (let i = 0; i < orderDataRows.length; i++) {
    const rowObj = {};
    orderHeaderIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = orderDataRows[i][colIndex];
    });
    if (parseText(rowObj['Order ID']) === orderId) {
      orderRowIndex = i;
      currentStatus = normalizeLifecycle(parseText(rowObj['Order Status']));
      currentStage = parseText(rowObj['Current Stage']) || 'Order Received';
      break;
    }
  }

  let newOrderStatus = currentStatus;
  let newCurrentStage = currentStage;

  if (!isStockCheckProtected(currentStatus)) {
    if (!allItemsFullyAvailable) {
      newOrderStatus = LIFECYCLE.MATERIAL_REQUIRED;
    } else if (currentStatus === LIFECYCLE.MATERIAL_REQUIRED) {
      newOrderStatus = LIFECYCLE.PROCESSING;
    }
    // Won is a business status from the Customers pipeline — preserve it.
    if (currentStatus === LIFECYCLE.WON) {
      newOrderStatus = LIFECYCLE.WON;
    }
    // Stage mirrors the master status — no separate vocabulary.
    newCurrentStage = stageForStatus(newOrderStatus);
  } else if (currentStatus === LIFECYCLE.CLOSED) {
    newCurrentStage = stageForStatus(LIFECYCLE.CLOSED);
  }

  let statusChanged = false;
  let stageChanged = false;

  if (orderRowIndex >= 0) {
    statusChanged = currentStatus !== newOrderStatus;
    stageChanged = currentStage !== newCurrentStage;

    if (statusChanged || stageChanged) {
      // Safety: never write an invalid transition from stock check
      if (statusChanged) {
        const check = assertTransition(currentStatus, newOrderStatus);
        if (!check.ok) {
          newOrderStatus = currentStatus;
          statusChanged = false;
        }
      }
      if (statusChanged || stageChanged) {
        await updateRow(SHEET_NAMES.ORDERS, orderRowIndex, {
          'Order Status': newOrderStatus,
          'Current Stage': newCurrentStage,
          'Updated By': user,
          'Updated Date': today,
        });
        orderUpdated = true;

        if (statusChanged) {
          queueNotificationEvent({
            orderId,
            eventType: 'STATUS_CHANGED',
            previousStatus: currentStatus,
            newStatus: newOrderStatus,
            user,
          }).catch((err) => {
            console.warn(`[orders] Failed to queue stock check notification for ${orderId}:`, err.message);
          });
        }
      }
    }

    // Material Request workflow sync (idempotent)
    if (newOrderStatus === LIFECYCLE.MATERIAL_REQUIRED) {
      await createMaterialRequest(orderId, user).catch((err) => {
        console.warn(`[orders] Auto-create MR failed for ${orderId}:`, err.message);
      });
    } else if (newOrderStatus === LIFECYCLE.PROCESSING && currentStatus === LIFECYCLE.MATERIAL_REQUIRED) {
      await resolveMaterialRequestForOrder(orderId, user).catch((err) => {
        console.warn(`[orders] Auto-resolve MR failed for ${orderId}:`, err.message);
      });
    }
  } else {
    errors.push('Order not found in Orders sheet');
  }

  // 7. Log activity
  if (itemsUpdated > 0 || orderUpdated) {
    logActivity({
      type: 'Stock Checked',
      user,
      message: `Stock checked for order ${orderId}: ${orderItems.length} item(s) checked, ${itemsUpdated} updated, stage: ${newCurrentStage}`,
      meta: {
        entityType: 'Orders',
        department: 'Orders',
        entityId: orderId,
        oldStatus: statusChanged ? currentStatus : '',
        newStatus: statusChanged ? newOrderStatus : '',
      },
    });
  }

  return {
    orderId,
    itemsChecked: orderItems.length,
    itemsUpdated,
    orderUpdated,
    stageChanged: newCurrentStage !== currentStage,
    newStage: newCurrentStage,
    newStatus: newOrderStatus,
    errors,
  };
}

/**
 * Re-checks stock for all items in an order using FRESH inventory data
 * (bypasses the 30-second cache). Use this after Logistics manually
 * updates the Inventory sheet to get the latest stock values.
 *
 * The Inventory sheet IS the Logistics stock source — OTD never writes
 * to it. This function only reads the latest data and updates Order_Items
 * with recalculated Available/Reserved/Short quantities.
 */
export async function recheckOrderStock(orderId, user = 'System') {
  const today = todaySheetDate();

  // 1. Load order items (fresh read)
  const orderItems = await getOrderItems(orderId);
  if (orderItems.length === 0) {
    return { orderId, itemsChecked: 0, itemsUpdated: 0, orderUpdated: false, stageChanged: false, errors: ['Order has no items'] };
  }

  // 2. Force-fresh inventory read (bypasses cache — latest Logistics data)
  const { records: inventoryRecords } = await loadInventory({ forceRefresh: true });

  const inventoryMap = new Map();
  for (const record of inventoryRecords) {
    if (record.hasPartNo) {
      const key = record.partNo.trim().toLowerCase();
      if (!inventoryMap.has(key)) {
        inventoryMap.set(key, record.calc.totalQty);
      }
    }
  }

  // 3. Re-check each order item against fresh inventory
  const itemUpdates = [];
  let allItemsFullyAvailable = true;
  const errors = [];

  for (const item of orderItems) {
    const requiredQty = item.requiredQty || item.orderedQty || 0;
    const partNo = item.partNo ? item.partNo.trim() : '';
    const partNoKey = partNo.toLowerCase();

    let availableQty = 0;
    if (partNo && inventoryMap.has(partNoKey)) {
      availableQty = inventoryMap.get(partNoKey);
    }

    const reservedQty = Math.min(requiredQty, availableQty);
    const shortQty = Math.max(requiredQty - availableQty, 0);

    let fulfillmentType = '';
    let itemStatus = '';

    if (shortQty === 0) {
      fulfillmentType = 'Full Stock';
      itemStatus = 'Ready';
    } else if (availableQty > 0) {
      fulfillmentType = 'Partial Stock';
      itemStatus = 'Material Required';
      allItemsFullyAvailable = false;
    } else {
      fulfillmentType = 'Material Required';
      itemStatus = 'Material Required';
      allItemsFullyAvailable = false;
    }

    const hasChanged =
      item.availableQty !== availableQty ||
      item.reservedQty !== reservedQty ||
      item.shortQty !== shortQty ||
      item.fulfillmentType !== fulfillmentType ||
      item.itemStatus !== itemStatus;

    if (hasChanged) {
      itemUpdates.push({
        rowIndex: item.__rowIndex,
        values: {
          'Available Qty': availableQty,
          'Reserved Qty': reservedQty,
          'Short Qty': shortQty,
          'Fulfillment Type': fulfillmentType,
          'Item Status': itemStatus,
        },
      });
    }
  }

  // 4. Write item updates to sheet — ONE fresh verification read + ONE batched
  // write for the whole order (instead of a full sheet re-read per item).
  let itemsUpdated = 0;
  if (itemUpdates.length > 0) {
    const itemsById = new Map(orderItems.map((item) => [item.orderItemId, item]));
    const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });
    const idCol = headerIndex.find((h) => h.baseNormalized === 'order item id');
    const verified = [];
    for (const update of itemUpdates) {
      if (idCol) {
        const currentId = parseText(dataRows[update.rowIndex]?.[idCol.colIndex] ?? '');
        const expectedItem = itemsById.get(currentId);
        if (currentId && expectedItem) {
          // expectedId makes the batch re-verify the exact item at write time.
          verified.push({ rowIndex: update.rowIndex, values: update.values, expectedId: currentId });
        }
      }
    }
    if (verified.length > 0) {
      const batch = await updateRows(SHEET_NAMES.ORDER_ITEMS, verified, { expectedIdColumn: 'Order Item ID' });
      itemsUpdated = batch.rowsUpdated;
    }
  }

  // 5. Load current order row, then determine stage — NEVER rewrite lifecycle
  // for protected statuses (same protection as checkOrderStock).
  let orderUpdated = false;
  const { headerRow: orderHeaderRow, headerIndex: orderHeaderIndex, dataRows: orderDataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });
  let orderRowIndex = -1;
  let currentStatus = LIFECYCLE.PROCESSING;
  let currentStage = 'Order Received';
  for (let i = 0; i < orderDataRows.length; i++) {
    const rowObj = {};
    orderHeaderIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = orderDataRows[i][colIndex];
    });
    if (parseText(rowObj['Order ID']) === orderId) {
      orderRowIndex = i;
      currentStatus = normalizeLifecycle(parseText(rowObj['Order Status']));
      currentStage = parseText(rowObj['Current Stage']) || 'Order Received';
      break;
    }
  }

  let newOrderStatus = currentStatus;
  let newCurrentStage = currentStage;

  if (!isStockCheckProtected(currentStatus)) {
    if (!allItemsFullyAvailable) {
      newOrderStatus = LIFECYCLE.MATERIAL_REQUIRED;
    } else if (currentStatus === LIFECYCLE.MATERIAL_REQUIRED) {
      newOrderStatus = LIFECYCLE.PROCESSING;
    }
    if (currentStatus === LIFECYCLE.WON) {
      newOrderStatus = LIFECYCLE.WON;
    }
    // Stage mirrors the master status — no separate vocabulary.
    newCurrentStage = stageForStatus(newOrderStatus);
  } else if (currentStatus === LIFECYCLE.CLOSED) {
    newCurrentStage = stageForStatus(LIFECYCLE.CLOSED);
  }

  let statusChanged = false;
  let stageChanged = false;

  if (orderRowIndex >= 0) {
    statusChanged = currentStatus !== newOrderStatus;
    stageChanged = currentStage !== newCurrentStage;

    if (statusChanged || stageChanged) {
      if (statusChanged) {
        const check = assertTransition(currentStatus, newOrderStatus);
        if (!check.ok) {
          newOrderStatus = currentStatus;
          statusChanged = false;
        }
      }
      if (statusChanged || stageChanged) {
        await updateRow(SHEET_NAMES.ORDERS, orderRowIndex, {
          'Order Status': newOrderStatus,
          'Current Stage': newCurrentStage,
          'Updated By': user,
          'Updated Date': today,
        });
        orderUpdated = true;

        if (statusChanged) {
          queueNotificationEvent({
            orderId,
            eventType: 'STATUS_CHANGED',
            previousStatus: currentStatus,
            newStatus: newOrderStatus,
            user,
          }).catch((err) => {
            console.warn(`[orders] Failed to queue recheck stock notification for ${orderId}:`, err.message);
          });
        }
      }
    }

    // Material Request workflow sync (idempotent)
    if (newOrderStatus === LIFECYCLE.MATERIAL_REQUIRED) {
      await createMaterialRequest(orderId, user).catch((err) => {
        console.warn(`[orders] Auto-create MR failed for ${orderId}:`, err.message);
      });
    } else if (newOrderStatus === LIFECYCLE.PROCESSING && currentStatus === LIFECYCLE.MATERIAL_REQUIRED) {
      await resolveMaterialRequestForOrder(orderId, user).catch((err) => {
        console.warn(`[orders] Auto-resolve MR failed for ${orderId}:`, err.message);
      });
    }
  } else {
    errors.push('Order not found in Orders sheet');
  }

  // 7. Log activity
  logActivity({
    type: 'Stock Re-checked',
    user,
    message: `Stock re-checked for order ${orderId} (fresh read): ${orderItems.length} item(s) checked, ${itemsUpdated} updated, stage: ${newCurrentStage}`,
    meta: {
      entityType: 'Orders',
      department: 'Orders',
      entityId: orderId,
      oldStatus: statusChanged ? currentStatus : '',
      newStatus: statusChanged ? newOrderStatus : '',
    },
  });

  return {
    orderId,
    itemsChecked: orderItems.length,
    itemsUpdated,
    orderUpdated,
    stageChanged: newCurrentStage !== currentStage,
    newStage: newCurrentStage,
    newStatus: newOrderStatus,
    errors,
  };
}

/**
 * Re-checks stock for all active orders currently in "Material Required" status.
 * Evaluates each order against fresh inventory. If all required materials for an
 * order are now available, moves the order to "Processing" and auto-resolves its MR.
 *
 * Triggered automatically after inventory stock updates (Excel import, refresh, item update).
 *
 * Returns { checkedOrders: number, movedOrders: Array<string>, errors: Array<string> }
 */
export async function recheckMaterialRequiredOrders(user = 'System') {
  try {
    const rows = await getRows(SHEET_NAMES.ORDERS);
    const mrOrders = rows.filter((r) => {
      const oid = parseText(r['Order ID']);
      const st = parseText(r['Order Status']).trim().toLowerCase();
      return oid !== '' && (st === 'material required' || st === 'mr');
    });

    if (mrOrders.length === 0) {
      return { checkedOrders: 0, movedOrders: [], errors: [] };
    }

    const movedOrders = [];
    const errors = [];

    for (const row of mrOrders) {
      const orderId = parseText(row['Order ID']);
      if (!orderId) continue;
      try {
        const result = await recheckOrderStock(orderId, user);
        if (result.newStatus === LIFECYCLE.PROCESSING && result.orderUpdated) {
          movedOrders.push(orderId);
        }
        if (result.errors && result.errors.length > 0) {
          errors.push(...result.errors.map((e) => `[${orderId}] ${e}`));
        }
      } catch (err) {
        errors.push(`[${orderId}] ${err.message}`);
      }
    }

    if (movedOrders.length > 0) {
      logActivity({
        type: 'MR Orders Auto-Rechecked',
        user,
        message: `Auto-rechecked ${mrOrders.length} Material Required order(s). ${movedOrders.length} order(s) moved to Processing: ${movedOrders.join(', ')}`,
        meta: { entityType: 'Orders', department: 'Orders', movedOrders },
      });
    }

    return {
      checkedOrders: mrOrders.length,
      movedOrders,
      errors,
    };
  } catch (err) {
    console.warn('[orders] Error rechecking Material Required orders:', err.message);
    return { checkedOrders: 0, movedOrders: [], errors: [err.message] };
  }
}

/**
 * Controlled lifecycle transition for an Order. The ONLY supported way for
 * workflow actions (invoice/payment/dispatch/delivery/cancel) to change
 * Order Status. Validates via the state machine and rejects terminal jumps.
 */
export async function setOrderLifecycle(orderId, nextStatus, user = 'System', { allowTerminalSource = false, force = false } = {}) {
  const today = todaySheetDate();
  const target = normalizeLifecycle(nextStatus);

  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });
  let rowIndex = -1;
  let currentStatus = '';
  let currentStage = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Order ID']) === orderId) {
      rowIndex = i;
      currentStatus = normalizeLifecycle(parseText(rowObj['Order Status']));
      currentStage = parseText(rowObj['Current Stage']) || '';
      break;
    }
  }
  if (rowIndex === -1) {
    throw new Error('Order not found in Orders sheet');
  }

  if (currentStatus === target) {
    return { success: true, orderId, status: currentStatus, changed: false };
  }

  // force: Complete Delivery finalizes Order → Delivered even when the
  // Order lifecycle is out of sync (e.g. still Processing).
  if (!allowTerminalSource && !force) {
    const check = assertTransition(currentStatus, target);
    if (!check.ok) {
      return { success: false, orderId, error: check.error, status: currentStatus };
    }
  }

  await updateRow(SHEET_NAMES.ORDERS, rowIndex, {
    'Order Status': target,
    // Stage is a mirror of the master status — one vocabulary only.
    'Current Stage': stageForStatus(target),
    'Updated By': user,
    'Updated Date': today,
  });

  logActivity({
    type: 'Order Lifecycle',
    user,
    message: `Order ${orderId} status: ${currentStatus} → ${target}`,
    meta: {
      entityType: 'Orders',
      department: 'Orders',
      entityId: orderId,
      oldStatus: currentStatus,
      newStatus: target,
    },
  });

  queueNotificationEvent({
    orderId,
    eventType: 'STATUS_CHANGED',
    previousStatus: currentStatus,
    newStatus: target,
    user,
  }).catch((err) => {
    console.warn(`[orders] Failed to queue lifecycle notification for ${orderId}:`, err.message);
  });

  return { success: true, orderId, status: target, previousStatus: currentStatus, changed: true };
}

/**
 * Updates specific fields on an Order row.
 * Order Status is NOT freely editable here — use setOrderLifecycle.
 * Allowed fields: Priority, Expected Delivery Date, Order Remark,
 * Current Stage, Customer PO No, Customer PO Date, Sales Person, Division.
 * A legacy 'Order Status' payload is only honored for Cancelled (cancel flow).
 */
export async function updateOrder(orderId, updates, user = 'System') {
  const today = todaySheetDate();

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Order ID']) === orderId) {
      rowIndex = i;
      oldStatus = normalizeLifecycle(parseText(rowObj['Order Status']));
      break;
    }
  }

  if (rowIndex === -1) {
    throw new Error('Order not found in Orders sheet');
  }

  const allowedFields = [
    'Priority', 'Expected Delivery Date', 'Order Remark',
    'Current Stage', 'Customer PO No', 'Customer PO Date', 'Sales Person',
    'Division', 'Payment Terms', 'Terms Of Delivery',
  ];

  const sanitizedUpdates = {};
  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      sanitizedUpdates[field] = updates[field];
    }
  }

  // Free-form status changes are rejected except cancellation via legacy payload.
  let lifecycleChanged = false;
  if (updates['Order Status'] !== undefined) {
    const requested = normalizeLifecycle(updates['Order Status']);
    if (requested === LIFECYCLE.CANCELLED) {
      if (isTerminal(oldStatus) && oldStatus !== LIFECYCLE.CANCELLED) {
        throw new Error(`Order is ${oldStatus} and cannot be cancelled.`);
      }
      if (oldStatus !== LIFECYCLE.CANCELLED) {
        sanitizedUpdates['Order Status'] = LIFECYCLE.CANCELLED;
        sanitizedUpdates['Current Stage'] = stageForStatus(LIFECYCLE.CANCELLED);
        lifecycleChanged = true;
      }
    } else if (requested !== oldStatus) {
      throw new Error(
        'Order Status cannot be edited directly. Use the workflow actions (invoice, payment, dispatch, delivery) or cancel the order.'
      );
    }
  }

  if (Object.keys(sanitizedUpdates).length === 0) {
    return { updated: 0, orderId };
  }

  sanitizedUpdates['Updated By'] = user;
  sanitizedUpdates['Updated Date'] = today;

  await updateRow(SHEET_NAMES.ORDERS, rowIndex, sanitizedUpdates);

  const newStatus = sanitizedUpdates['Order Status'] || oldStatus;
  if (newStatus !== oldStatus) {
    logActivity({
      type: lifecycleChanged ? 'Order Cancelled' : 'Order Updated',
      user,
      message: `Order ${orderId} status updated: ${oldStatus} → ${newStatus}`,
      meta: {
        entityType: 'Orders',
        department: 'Orders',
        entityId: orderId,
        oldStatus,
        newStatus,
      },
    });

    queueNotificationEvent({
      orderId,
      eventType: 'STATUS_CHANGED',
      previousStatus: oldStatus,
      newStatus,
      user,
    }).catch((err) => {
      console.warn(`[orders] Failed to queue update order notification for ${orderId}:`, err.message);
    });
  }

  return { updated: Object.keys(sanitizedUpdates).length, orderId };
}

/** True when items may still be added/edited/deleted on this order. */
function assertItemsEditable(order) {
  if (!order) throw new Error('Order not found.');
  const status = normalizeLifecycle(order.orderStatus);
  if (status === LIFECYCLE.CANCELLED) {
    throw new Error('Cannot modify items on a Cancelled order.');
  }
  if (status === LIFECYCLE.DELIVERED || status === LIFECYCLE.CLOSED) {
    throw new Error(`Cannot modify items on a ${status} order.`);
  }
}

/**
 * Reads a single order by Order ID from the Orders sheet.
 * Avoids reading all orders — only the matching row is parsed.
 * Order Value backfill is done in-memory from items (never written on GET).
 */
export async function getOrderById(orderId, { fresh = true } = {}) {
  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: fresh });
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    // Same duplicate-header rule as getRows(): keep the first non-empty value.
    headerIndex.forEach(({ colIndex, original }) => {
      const cell = dataRows[i][colIndex];
      if (cell === undefined || cell === null || cell === '') return;
      if (rowObj[original] === undefined || String(rowObj[original]).trim() === '') {
        rowObj[original] = cell;
      }
    });
    if (parseText(rowObj['Order ID']) === orderId) {
      return serializeOrder(rowObj);
    }
  }
  return null;
}

/**
 * Gets order details with items and stock info for the order detail view.
 * Also includes partial-fulfillment totals and related module references
 * (invoice / MR) so the UI can show one lifecycle + one next action.
 *
 * @param {boolean} fresh - forwarded to getOrderItems. Read paths (order detail,
 *   Material Request detail) pass { fresh: false } to be served from the read
 *   cache; mutation paths keep the default (forced re-read) behavior.
 */
export async function getOrderWithItems(orderId, { fresh = true } = {}) {
  const order = await getOrderById(orderId, { fresh });
  if (!order) return null;

  // Independent reads: Order_Items / Invoices / Material_Requests are separate
  // sheets and none of them is derived from another. Failures stay isolated
  // per sheet exactly as before (.catch -> null mirrors the old try/catch).
  const [items, invoiceRows, mrRows] = await Promise.all([
    getOrderItems(orderId, { fresh }),
    getRows(SHEET_NAMES.INVOICES).catch(() => null),
    getRows(SHEET_NAMES.MATERIAL_REQUESTS).catch(() => null),
  ]);

  // Order value backfill from items (in-memory only, never writes on GET).
  // Computed from items already fetched — avoids a second full Order_Items read.
  if ((order.orderValue === null || order.orderValue === 0) && items.length > 0) {
    const sumBasic = items.reduce((sum, item) => {
      let b = item.basicAmount || 0;
      if (b <= 0) {
        const qty = item.orderedQty || item.requiredQty || 0;
        const price = item.unitPrice || 0;
        b = qty * price;
      }
      return sum + b;
    }, 0);

    const sumGst = items.reduce((sum, item) => {
      let g = item.gstAmount || 0;
      if (g <= 0) {
        const b = (item.basicAmount || 0) > 0 ? item.basicAmount : ((item.orderedQty || 0) * (item.unitPrice || 0));
        const rate = item.gstRate || 0;
        if (rate > 0) g = (b * rate) / 100;
      }
      return sum + g;
    }, 0);

    const sumTotal = items.reduce((sum, item) => {
      let t = item.totalAmount || 0;
      if (t <= 0) {
        const b = (item.basicAmount || 0) > 0 ? item.basicAmount : ((item.orderedQty || 0) * (item.unitPrice || 0));
        let g = item.gstAmount || 0;
        if (g <= 0) {
          const rate = item.gstRate || 0;
          if (rate > 0) g = (b * rate) / 100;
        }
        t = b + g;
      }
      return sum + t;
    }, 0);

    if (sumBasic > 0 || sumTotal > 0) {
      order.orderValue = sumBasic > 0 ? sumBasic : sumTotal;
      order.gstAmount = sumGst;
      order.totalOrderAmount = sumTotal > 0 ? sumTotal : sumBasic;
    }
  }

  // Calculate summary from items (authoritative source)
  const summary = items.reduce(
    (acc, item) => {
      acc.totalRequired += item.requiredQty || 0;
      acc.totalAvailable += item.availableQty || 0;
      acc.totalReserved += item.reservedQty || 0;
      acc.totalShort += item.shortQty || 0;
      acc.totalInvoiced += item.invoicedQty || 0;
      acc.totalDispatched += item.dispatchedQty || 0;
      acc.totalDelivered += item.deliveredQty || 0;
      return acc;
    },
    { totalRequired: 0, totalAvailable: 0, totalReserved: 0, totalShort: 0, totalInvoiced: 0, totalDispatched: 0, totalDelivered: 0 }
  );

  // Derive hasShortage from actual item-level data (any item not fully available = shortage)
  summary.hasShortage = summary.totalShort > 0;

  // Partial fulfillment quantities
  summary.totalPendingInvoice = Math.max(summary.totalRequired - summary.totalInvoiced, 0);
  summary.totalPendingDelivery = Math.max(summary.totalRequired - summary.totalDelivered, 0);
  summary.partiallyFulfilled = summary.totalInvoiced > 0 && summary.totalPendingInvoice > 0;

  // Derive allItemsFullyAvailable from item fulfillmentType (authoritative per-item state)
  const stockChecked = items.length > 0 && items.some((item) => item.fulfillmentType && item.fulfillmentType.trim() !== '');
  summary.allItemsFullyAvailable = stockChecked && items.every((item) => item.fulfillmentType === 'Full Stock');
  summary.stockChecked = stockChecked;

  // Qty still invoiceable now: min(remaining, available) per item
  summary.invoiceableQty = items.reduce((sum, item) => {
    const ordered = item.requiredQty || item.orderedQty || 0;
    const invoiced = item.invoicedQty || 0;
    const remaining = Math.max(ordered - invoiced, 0);
    const available = item.availableQty || 0;
    return sum + Math.min(remaining, available);
  }, 0);

  // Related module references (resolved via Order ID — status stays on Orders)
  let invoice = null;
  let materialRequest = null;
  if (invoiceRows) {
    const active = invoiceRows
      .filter((r) => parseText(r['Order ID']) === orderId && parseText(r['Invoice ID']))
      .filter((r) => parseText(r['Invoice Status']).toLowerCase() !== 'cancelled');
    if (active.length > 0) {
      const row = active[active.length - 1];
      invoice = {
        invoiceId: parseText(row['Invoice ID']),
        invoiceNumber: parseText(row['Invoice Number']),
        invoiceStatus: parseText(row['Invoice Status']),
        totalInvoiceAmount: parseNumber(row['Total Invoice Amount']),
      };
    }
  } /* else: invoices sheet unavailable */

  if (mrRows) {
    const activeMr = mrRows
      .filter((r) => parseText(r['Order ID']) === orderId && parseText(r['Material Request ID']))
      .filter((r) => parseText(r['Status']).toLowerCase() !== 'cancelled');
    if (activeMr.length > 0) {
      const row = activeMr[activeMr.length - 1];
      materialRequest = {
        mrId: parseText(row['Material Request ID']),
        status: parseText(row['Status']) || 'Pending',
        shortQty: parseNumber(row['Short Qty']) || 0,
      };
    }
  } /* else: MR sheet unavailable */

  return { order, items, summary, invoice, materialRequest };
}

/**
 * Checks if an order is eligible for closure.
 * Validates: all items Ready, invoice exists & not cancelled, payment satisfied,
 * dispatch completed, delivery completed, POD verified where applicable.
 */
export async function checkOrderClosureEligibility(orderId) {
  const pending = [];

  // 1. Load order
  const orders = await getOrders();
  const order = orders.find((o) => o.orderId === orderId);
  if (!order) {
    return { eligible: false, pending: ['Order not found'] };
  }

  if (order.orderStatus === 'Closed') {
    return { eligible: false, pending: ['Order is already Closed'] };
  }

  if (order.orderStatus === 'Cancelled') {
    return { eligible: false, pending: ['Order is Cancelled'] };
  }

  // 2. Check all items are Ready
  const items = await getOrderItems(orderId);
  const nonReadyItems = items.filter((item) => item.itemStatus !== 'Ready');
  if (nonReadyItems.length > 0) {
    pending.push(`${nonReadyItems.length} item(s) not Ready (${nonReadyItems.map((i) => i.partNo || i.orderItemId).join(', ')})`);
  }

  // 3. Check invoice exists and is not cancelled
  const invoiceRows = await getRows(SHEET_NAMES.INVOICES);
  const orderInvoices = invoiceRows.filter((r) => parseText(r['Order ID']) === orderId);
  const activeInvoice = orderInvoices.find((r) => {
    const status = parseText(r['Invoice Status']).toLowerCase();
    return status !== 'cancelled';
  });

  if (!activeInvoice) {
    pending.push('No active Invoice (all invoices are cancelled or missing)');
  }

  // 4. Check payment condition - look at Payments for the invoice
  if (activeInvoice) {
    const invoiceId = parseText(activeInvoice['Invoice ID']);
    const invoiceAmount = parseNumber(activeInvoice['Total Invoice Amount']) || 0;
    const paymentRows = await getRows(SHEET_NAMES.PAYMENTS);
    const invoicePayments = paymentRows.filter((r) => parseText(r['Invoice ID']) === invoiceId);

    const totalPaid = invoicePayments.reduce((sum, p) => {
      const status = parseText(p['Payment Status']).toLowerCase();
      if (status === 'verified' || status === 'cleared') {
        return sum + (parseNumber(p['Payment Amount']) || 0);
      }
      return sum;
    }, 0);

    const paymentTerms = parseText(order.paymentTerms).toLowerCase();
    if (paymentTerms.includes('full') || paymentTerms.includes('100')) {
      if (totalPaid < invoiceAmount - 0.01) {
        pending.push(`Payment incomplete: paid ${totalPaid} of ${invoiceAmount}`);
      }
    }
  }

  // 5. Check dispatch completed
  const dispatchRows = await getRows(SHEET_NAMES.DISPATCH);
  const orderDispatches = dispatchRows.filter((r) => parseText(r['Order ID']) === orderId);
  const completedDispatches = orderDispatches.filter((r) =>
    parseText(r['Dispatch Status']).toLowerCase() === 'completed'
  );

  if (orderDispatches.length === 0) {
    pending.push('No Dispatch created');
  } else if (completedDispatches.length === 0) {
    pending.push('Dispatch not yet Completed');
  }

  // 6. Check delivery completed and POD verified
  const deliveryRows = await getRows(SHEET_NAMES.DELIVERY);
  const orderDeliveries = deliveryRows.filter((r) => parseText(r['Order ID']) === orderId);
  const completedDeliveries = orderDeliveries.filter((r) =>
    parseText(r['Delivery Status']).toLowerCase() === 'completed' ||
    parseText(r['Delivery Status']).toLowerCase() === 'verified'
  );

  if (orderDeliveries.length === 0) {
    pending.push('No Delivery created');
  } else {
    // Check POD verification for deliveries that have POD
    const deliveriesNeedingPOD = orderDeliveries.filter((r) => {
      const podNumber = parseText(r['POD Number']);
      const status = parseText(r['Delivery Status']).toLowerCase();
      return podNumber && status !== 'completed' && status !== 'verified';
    });

    if (deliveriesNeedingPOD.length > 0) {
      pending.push(`${deliveriesNeedingPOD.length} Delivery(ies) pending POD verification`);
    }

    if (completedDeliveries.length === 0 && orderDeliveries.length > 0) {
      pending.push('Delivery not yet Completed');
    }
  }

  return {
    eligible: pending.length === 0,
    pending,
    order,
  };
}

/**
 * Closes an order after verifying all conditions are met.
 * Sets Order Status = Closed, Current Stage = Closed (mirrors the master status).
 */
export async function closeOrder(orderId, user = 'System') {
  const today = todaySheetDate();

  const eligibility = await checkOrderClosureEligibility(orderId);
  if (!eligibility.eligible) {
    return { success: false, errors: eligibility.pending };
  }

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  let oldStage = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Order ID']) === orderId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Order Status']) || '';
      oldStage = parseText(rowObj['Current Stage']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, errors: ['Order not found in Orders sheet'] };
  }

  await updateRow(SHEET_NAMES.ORDERS, rowIndex, {
    'Order Status': 'Closed',
    'Current Stage': stageForStatus('Closed'),
    'Updated By': user,
    'Updated Date': today,
  });

  logActivity({
    type: 'Order Closed',
    user,
    message: `Order ${orderId} closed. All steps verified: items ready, invoiced, dispatched, delivered.`,
    meta: {
      entityType: 'Orders',
      department: 'Orders',
      entityId: orderId,
      oldStatus,
      newStatus: 'Closed',
    },
  });

  queueNotificationEvent({
    orderId,
    eventType: 'STATUS_CHANGED',
    previousStatus: oldStatus,
    newStatus: 'Closed',
    user,
  }).catch((err) => {
    console.warn(`[orders] Failed to queue close order notification for ${orderId}:`, err.message);
  });

  return {
    success: true,
    orderId,
    oldStatus,
    oldStage,
  };
}

/**
 * Adds a new Order Item to an existing order.
 * Validates that the Part No exists in inventory and that no duplicate
 * Part No exists within the same order.
 * After adding, runs stock check to calculate Available/Reserved/Short.
 */
export async function addOrderItem(orderId, partNo, requiredQty, user = 'System') {
  if (!orderId || !partNo || !requiredQty || requiredQty <= 0) {
    throw new Error('orderId, partNo, and a positive requiredQty are required.');
  }

  // Verify order exists
  const orders = await getOrders();
  const order = orders.find((o) => o.orderId === orderId);
  if (!order) throw new Error('Order not found.');
  assertItemsEditable(order);

  // Verify part exists in inventory
  const inventoryPart = await findByPartNo(partNo.trim());
  if (!inventoryPart) {
    throw new Error(`Part Number "${partNo}" not found in inventory.`);
  }

  // Check for duplicate Part No within the same order
  const existingItems = await getOrderItems(orderId);
  const duplicate = existingItems.find(
    (item) => item.partNo && item.partNo.trim().toLowerCase() === partNo.trim().toLowerCase()
  );
  if (duplicate) {
    throw new Error(`Part Number "${partNo}" already exists in this order (Item: ${duplicate.orderItemId}).`);
  }

  // Load fresh order items sheet for ID generation
  let existingItemIds = [];
  try {
    const { dataRows, headerIndex } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });
    const idCol = headerIndex.find((h) => h.baseNormalized === 'order item id');
    if (idCol) {
      for (const row of dataRows) {
        const id = parseText(row[idCol.colIndex]);
        if (id) existingItemIds.push(id);
      }
    }
  } catch {
    // If we can't read existing items, proceed with empty list
  }

  const itemId = await generateId(SHEET_NAMES.ORDER_ITEMS, existingItemIds);
  const today = todaySheetDate();

  const itemRow = {
    'Order Item ID': itemId,
    'Order ID': orderId,
    'Customer ID': order.customerId || '',
    'Part No': partNo.trim(),
    'Description': inventoryPart.description || '',
    'HSN Code': inventoryPart.hsnCode || '',
    'UOM': inventoryPart.uom || '',
    'Ordered Qty': requiredQty,
    'Unit Price': 0,
    'Discount': 0,
    'Other Rate': 0,
    'GST Rate': 0,
    'Basic Amount': 0,
    'GST Amount': 0,
    'Total Amount': 0,
    'Availability': inventoryPart.calc?.stockStatus || '',
    'Required Qty': requiredQty,
    'Available Qty': 0,
    'Reserved Qty': 0,
    'Short Qty': 0,
    'Fulfillment Type': '',
    'Item Status': 'Pending',
    'Expected Date': '',
    'Remark': '',
  };

  await appendRows(SHEET_NAMES.ORDER_ITEMS, [itemRow]);

  // Run stock check to calculate Available/Reserved/Short for the new item
  try {
    await checkOrderStock(orderId, user);
  } catch (err) {
    console.warn(`[orders] Auto stock check failed after adding item: ${err.message}`);
  }

  logActivity({
    type: 'Order Item Added',
    user,
    message: `Added Part ${partNo} (Qty: ${requiredQty}) to Order ${orderId}`,
    meta: { entityType: 'Order Items', department: 'Orders', entityId: itemId, orderId },
  });

  return { success: true, itemId, orderId, partNo: partNo.trim(), requiredQty };
}

/**
 * Updates an existing Order Item.
 * Only allows changing Part No and Required Qty.
 * Automatically fetches Description from inventory when Part No changes.
 * After updating, runs stock check to recalculate values.
 */
export async function updateOrderItem(orderId, orderItemId, updates, user = 'System') {
  if (!orderId || !orderItemId) {
    throw new Error('orderId and orderItemId are required.');
  }

  // Terminal-order protection (Cancelled / Delivered / Closed)
  {
    const orders = await getOrders();
    const order = orders.find((o) => o.orderId === orderId);
    assertItemsEditable(order);
  }

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });

  let rowIndex = -1;
  let currentItem = null;
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Order Item ID']) === orderItemId &&
        parseText(rowObj['Order ID']) === orderId) {
      rowIndex = i;
      currentItem = rowObj;
      break;
    }
  }

  if (rowIndex === -1 || !currentItem) {
    throw new Error('Order Item not found.');
  }

  const safeUpdates = {};
  const newPartNo = updates.partNo !== undefined ? updates.partNo.trim() : parseText(currentItem['Part No']);
  const newRequiredQty = updates.requiredQty !== undefined ? Number(updates.requiredQty) : parseNumberOrZero(currentItem['Required Qty']);

  if (newRequiredQty <= 0) {
    throw new Error('Required Quantity must be a positive number.');
  }

  // If Part No changed, validate it exists in inventory
  if (updates.partNo !== undefined && updates.partNo.trim() !== parseText(currentItem['Part No'])) {
    const inventoryPart = await findByPartNo(updates.partNo.trim());
    if (!inventoryPart) {
      throw new Error(`Part Number "${updates.partNo}" not found in inventory.`);
    }

    // Check for duplicate Part No within the same order
    const existingItems = await getOrderItems(orderId);
    const duplicate = existingItems.find(
      (item) => item.orderItemId !== orderItemId &&
        item.partNo && item.partNo.trim().toLowerCase() === updates.partNo.trim().toLowerCase()
    );
    if (duplicate) {
      throw new Error(`Part Number "${updates.partNo}" already exists in this order (Item: ${duplicate.orderItemId}).`);
    }

    safeUpdates['Part No'] = updates.partNo.trim();
    safeUpdates['Description'] = inventoryPart.description || '';
    safeUpdates['HSN Code'] = inventoryPart.hsnCode || '';
    safeUpdates['UOM'] = inventoryPart.uom || '';
    safeUpdates['Availability'] = inventoryPart.calc?.stockStatus || '';
  }

  if (updates.requiredQty !== undefined) {
    safeUpdates['Required Qty'] = newRequiredQty;
    safeUpdates['Ordered Qty'] = newRequiredQty;
  }

  if (Object.keys(safeUpdates).length === 0) {
    return { success: true, updated: 0, orderItemId };
  }

  await updateRow(SHEET_NAMES.ORDER_ITEMS, rowIndex, safeUpdates, {
    expectedIdColumn: 'Order Item ID',
    expectedId: orderItemId,
  });

  // Run stock check to recalculate Available/Reserved/Short
  try {
    await checkOrderStock(orderId, user);
  } catch (err) {
    console.warn(`[orders] Auto stock check failed after updating item: ${err.message}`);
  }

  logActivity({
    type: 'Order Item Updated',
    user,
    message: `Updated Order Item ${orderItemId} in Order ${orderId}`,
    meta: { entityType: 'Order Items', department: 'Orders', entityId: orderItemId, orderId },
  });

  return { success: true, updated: 1, orderItemId };
}

/**
 * Deletes an Order Item from an order.
 * Does NOT delete associated Material Requests (preserves MR records).
 * After deleting, runs stock check to recalculate order-level values.
 */
export async function deleteOrderItem(orderId, orderItemId, user = 'System') {
  if (!orderId || !orderItemId) {
    throw new Error('orderId and orderItemId are required.');
  }

  // Terminal-order protection (Cancelled / Delivered / Closed)
  {
    const orders = await getOrders();
    const order = orders.find((o) => o.orderId === orderId);
    assertItemsEditable(order);
  }

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });

  let rowIndex = -1;
  let deletedPartNo = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Order Item ID']) === orderItemId &&
        parseText(rowObj['Order ID']) === orderId) {
      rowIndex = i;
      deletedPartNo = parseText(rowObj['Part No']);
      break;
    }
  }

  if (rowIndex === -1) {
    throw new Error('Order Item not found.');
  }

  // Clear the row by writing empty values to all columns
  const emptyValues = {};
  headerIndex.forEach(({ original }) => {
    emptyValues[original] = '';
  });
  await updateRow(SHEET_NAMES.ORDER_ITEMS, rowIndex, emptyValues);

  // Run stock check to recalculate after deletion
  try {
    await checkOrderStock(orderId, user);
  } catch (err) {
    console.warn(`[orders] Auto stock check failed after deleting item: ${err.message}`);
  }

  logActivity({
    type: 'Order Item Deleted',
    user,
    message: `Deleted Part ${deletedPartNo} (Item: ${orderItemId}) from Order ${orderId}`,
    meta: { entityType: 'Order Items', department: 'Orders', entityId: orderItemId, orderId },
  });

  return { success: true, deleted: 1, orderItemId, partNo: deletedPartNo };
}