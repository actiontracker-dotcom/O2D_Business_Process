import { readSheet, getRows, appendRows, updateRow, updateRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { setOrderLifecycle, getOrders, getOrderItems } from '@/lib/orders/ordersService';
import { LIFECYCLE, normalizeLifecycle, isTerminal, assertTransition, lifecycleAfterDelivery, filterByMasterOrLegacyStatus, stageForStatus } from '@/lib/orders/orderLifecycle';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';
import { createDelivery, getDeliveries } from '@/lib/delivery/deliveryService';
import { triggerEmailNotification, EMAIL_EVENTS } from '@/lib/email/emailService';
import { getFinancialSummaryEngine } from '@/lib/payments/financialSummaryService';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function serializeDispatch(row, lifecycleMap, customerMap) {
  const orderId = parseText(row['Order ID']);
  return {
    dispatchId: parseText(row['Dispatch ID']),
    orderId,
    invoiceId: parseText(row['Invoice ID']),
    dispatchNumber: parseText(row['Dispatch Number']),
    dispatchDate: normalizeExcelDate(row['Dispatch Date']) || parseText(row['Dispatch Date']) || '',
    customerId: parseText(row['Customer ID']),
    customerName: parseText(row['Customer Name']) || (orderId ? (customerMap?.get(orderId) || '') : '') || '',
    transporter: parseText(row['Transporter']),
    vehicleNumber: parseText(row['Vehicle Number']),
    lrNumber: parseText(row['LR Number']),
    dispatchQty: parseNumberOrZero(row['Dispatch Qty']),
    dispatchStatus: parseText(row['Dispatch Status']) || 'Pending',
    dispatchAddress: parseText(row['Dispatch Address']),
    preparedBy: parseText(row['Prepared By']),
    approvedBy: parseText(row['Approved By']),
    remark: parseText(row['Remark']),
    orderLifecycle: orderId ? (lifecycleMap?.get(orderId) || undefined) : undefined,
    __rowIndex: row.__rowIndex,
  };
}

async function buildLifecycleMap(orderIds) {
  const lifecycleMap = new Map();
  const customerMap = new Map();
  const ids = [...new Set((orderIds || []).filter(Boolean))];
  if (ids.length === 0) return { lifecycleMap, customerMap };
  try {
    const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS);
    const wanted = new Set(ids);
    for (const rowArray of dataRows) {
      const rowObj = {};
      headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
        if (original) rowObj[original] = rowArray[colIndex];
        if (baseNormalized) rowObj[baseNormalized] = rowArray[colIndex];
      });
      const oid = parseText(rowObj['Order ID'] || rowObj['order id']);
      if (oid && wanted.has(oid)) {
        lifecycleMap.set(oid, normalizeLifecycle(parseText(rowObj['Order Status'] || rowObj['order status'])));
        const cname = parseText(rowObj['Customer Name'] || rowObj['customer name']);
        if (cname) customerMap.set(oid, cname);
      }
    }
  } catch { /* omit */ }
  return { lifecycleMap, customerMap };
}

export async function getDispatches({ status, orderId, invoiceId } = {}) {
  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.DISPATCH);
  const rows = dataRows.map((r) => {
    const obj = {};
    headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
      if (original) obj[original] = r[colIndex];
      if (baseNormalized) obj[baseNormalized] = r[colIndex];
    });
    return obj;
  });
  let list = rows.filter((r) => String(r['Dispatch ID'] || r['dispatch id'] || '').trim() !== '');

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID']) === orderId);
  }

  if (invoiceId) {
    list = list.filter((r) => parseText(r['Invoice ID']) === invoiceId);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['Dispatch Date'] || '');
    const dateB = parseText(b['Dispatch Date'] || '');
    return dateB.localeCompare(dateA);
  });

  const { lifecycleMap, customerMap } = await buildLifecycleMap(list.map((r) => parseText(r['Order ID'])));

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'active dispatch' || wanted === 'dispatch') {
      list = list.filter((row) => {
        const lc = String(lifecycleMap.get(parseText(row['Order ID'])) || '').trim().toLowerCase();
        const st = String(parseText(row['Dispatch Status']) || '').trim().toLowerCase();
        return lc === 'dispatch' || st === 'pending';
      });
    } else if (wanted === 'all' || wanted === 'all dispatch' || wanted === 'history') {
      // Return all dispatches without filtering by stage
    } else {
      list = filterByMasterOrLegacyStatus(
        list,
        wanted,
        (row) => lifecycleMap.get(parseText(row['Order ID'])) || '',
        (row) => parseText(row['Dispatch Status'])
      );
    }
  }

  return list.map((row) => serializeDispatch(row, lifecycleMap, customerMap));
}

export async function getDispatchesPage({ status, search, customer, transporter, dispatchStatus, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const allDispatches = await getDispatches({ status });
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  const filtered = allDispatches.filter((d) => {
    if (search) {
      const term = String(search).trim().toLowerCase();
      if (term) {
        const searchable = [
          d.dispatchId,
          d.dispatchNumber,
          d.orderId,
          d.invoiceId,
          d.customerId,
          d.customerName,
          d.transporter,
          d.vehicleNumber,
          d.lrNumber,
          d.remark,
        ]
          .join(' ')
          .toLowerCase();
        if (!searchable.includes(term)) return false;
      }
    }

    if (customer) {
      const term = String(customer).trim().toLowerCase();
      if (term && !(d.customerName || '').toLowerCase().includes(term) && !(d.customerId || '').toLowerCase().includes(term)) {
        return false;
      }
    }

    if (transporter && (d.transporter || '').toLowerCase() !== transporter.toLowerCase()) {
      return false;
    }

    if (dispatchStatus && (d.dispatchStatus || '').toLowerCase() !== dispatchStatus.toLowerCase()) {
      return false;
    }

    if (!isDateInRange(d.dispatchDate, dateFrom, dateTo)) {
      return false;
    }

    return true;
  });

  const total = filtered.length;
  const safeLimit = Math.min(Math.max(Number.parseInt(limit ?? 20, 10) || 20, 1), 100);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(Number.parseInt(page ?? 1, 10) || 1, 1), totalPages);
  const start = (safePage - 1) * safeLimit;
  const engine = await getFinancialSummaryEngine();
  const rawSliced = filtered.slice(start, start + safeLimit);
  const data = rawSliced.map((d) => {
    const finSummary = d.invoiceId
      ? engine.getInvoiceFinancialSummary(d.invoiceId)
      : engine.getOrderFinancialSummary(d.orderId);
    return {
      ...d,
      financialSummary: finSummary,
    };
  });

  const customers = [...new Set(allDispatches.map((d) => d.customerName).filter(Boolean))];
  const transporters = [...new Set(allDispatches.map((d) => d.transporter).filter(Boolean))];
  const statuses = [...new Set(allDispatches.map((d) => d.dispatchStatus).filter(Boolean))];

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
      transporters,
      statuses,
    },
  };
}

export async function getDispatch(dispatchId) {
  if (!dispatchId) return null;
  const target = String(dispatchId).trim().toLowerCase();
  const rows = await getRows(SHEET_NAMES.DISPATCH);
  const row = rows.find((r) => {
    const id = parseText(r['Dispatch ID']).toLowerCase();
    const num = parseText(r['Dispatch Number']).toLowerCase();
    return id === target || num === target;
  });
  if (!row) return null;
  const orderId = parseText(row['Order ID']);
  const { lifecycleMap, customerMap } = await buildLifecycleMap([orderId]);
  const dispatch = serializeDispatch(row, lifecycleMap, customerMap);
  let items = [];
  if (orderId) {
    try {
      items = await getOrderItems(orderId);
    } catch { /* omit */ }
  }
  return { ...dispatch, items };
}

export async function checkDispatchEligibility(orderId, invoiceId) {
  const errors = [];

  if (!orderId) {
    return { eligible: false, errors: ['Order ID is required'] };
  }

  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });
  let orderRow = null;
  for (const r of dataRows) {
    const obj = {};
    headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
      if (original) obj[original] = r[colIndex];
      if (baseNormalized) obj[baseNormalized] = r[colIndex];
    });
    if (parseText(obj['Order ID'] || obj['order id']) === orderId) {
      orderRow = obj;
      break;
    }
  }

  if (!orderRow) {
    return { eligible: false, errors: ['Order not found'] };
  }

  const order = {
    orderId: parseText(orderRow['Order ID']),
    orderNumber: parseText(orderRow['Order Number']),
    customerId: parseText(orderRow['Customer ID']),
    customerName: parseText(orderRow['Customer Name']),
    orderStatus: normalizeLifecycle(parseText(orderRow['Order Status'])),
    currentStage: stageForStatus(parseText(orderRow['Order Status'])),
    totalOrderAmount: parseNumberOrZero(orderRow['Total Order Amount']),
  };

  if (isTerminal(order.orderStatus)) {
    errors.push(`Cannot dispatch a ${order.orderStatus} Order`);
  } else if (order.orderStatus !== LIFECYCLE.DISPATCH) {
    // Dispatch is only available once the workflow reaches the Dispatch stage
    errors.push(`Order lifecycle is "${order.orderStatus}" — dispatch is only available at the Dispatch stage.`);
  }

  if (invoiceId) {
    const invoiceRows = await getRows(SHEET_NAMES.INVOICES);
    const invoiceRow = invoiceRows.find((r) => parseText(r['Invoice ID']) === invoiceId);

    if (!invoiceRow) {
      errors.push('Invoice not found');
    } else {
      const invStatus = parseText(invoiceRow['Invoice Status']);
      if (invStatus.toLowerCase() === 'cancelled') {
        errors.push('Cannot dispatch against a cancelled Invoice');
      }
    }
  }

  const dispatchRows = await getRows(SHEET_NAMES.DISPATCH);
  const existingDispatches = dispatchRows.filter((r) => parseText(r['Order ID']) === orderId);
  if (existingDispatches.length > 0) {
    const pendingDispatch = existingDispatches.find((r) =>
      parseText(r['Dispatch Status']).toLowerCase() !== 'completed' &&
      parseText(r['Dispatch Status']).toLowerCase() !== 'cancelled'
    );
    if (pendingDispatch) {
      errors.push(`Order already has a pending Dispatch: ${parseText(pendingDispatch['Dispatch ID'])}`);
    }
  }

  return {
    eligible: errors.length === 0,
    errors,
    order,
  };
}

export async function createDispatch(dispatchData, user = 'System') {
  const today = todaySheetDate();

  const orderId = dispatchData.orderId;
  const invoiceId = dispatchData.invoiceId || '';

  const eligibility = await checkDispatchEligibility(orderId, invoiceId);
  if (!eligibility.eligible) {
    return { success: false, errors: eligibility.errors };
  }

  const order = eligibility.order;

  const dispatchQty = parseNumberOrZero(dispatchData.dispatchQty);
  if (dispatchQty <= 0) {
    return { success: false, errors: ['Dispatch quantity must be greater than zero'] };
  }

  const dispatchId = await generateId(SHEET_NAMES.DISPATCH);
  const dispatchNumber = dispatchData.dispatchNumber || `DSP-${orderId.slice(-4)}-${today.replace(/-/g, '')}`;

  const dispatchRow = {
    'Dispatch ID': dispatchId,
    'Order ID': orderId,
    'Invoice ID': invoiceId,
    'Dispatch Number': dispatchNumber,
    'Dispatch Date': dispatchData.dispatchDate || today,
    'Customer ID': dispatchData.customerId || order.customerId || '',
    'Transporter': dispatchData.transporter || '',
    'Vehicle Number': dispatchData.vehicleNumber || '',
    'LR Number': dispatchData.lrNumber || '',
    'Dispatch Qty': dispatchQty,
    'Dispatch Status': 'Pending',
    'Dispatch Address': dispatchData.dispatchAddress || '',
    'Prepared By': dispatchData.preparedBy || user,
    'Approved By': '',
    'Remark': dispatchData.remark || '',
  };

  await appendRows(SHEET_NAMES.DISPATCH, [dispatchRow]);

  logActivity({
    type: 'Dispatch Created',
    user,
    message: `Dispatch ${dispatchId} created for Order ${orderId}, Qty: ${dispatchQty}`,
    meta: { entityType: 'Dispatch', department: 'Dispatch', entityId: dispatchId, orderId },
  });

  triggerEmailNotification({
    event: EMAIL_EVENTS.DISPATCH_CREATED,
    orderId,
    previousStage: 'Payment',
    newStage: 'Dispatch',
    recordData: {
      id: dispatchId,
      dispatchNumber,
      customerName: order.customerName,
      orderStatus: 'Dispatch',
    },
    extraDetails: { user, recordId: dispatchId },
  });

  return {
    success: true,
    dispatchId,
    dispatchNumber,
    orderId,
    invoiceId,
    dispatchQty,
    orderNumber: order.orderNumber,
    customerName: order.customerName,
  };
}

export async function updateDispatch(dispatchId, updates, user = 'System') {
  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.DISPATCH, { forceRefresh: true });

  const target = String(dispatchId || '').trim().toLowerCase();
  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    const id = parseText(rowObj['Dispatch ID']).toLowerCase();
    const num = parseText(rowObj['Dispatch Number']).toLowerCase();
    if (id === target || num === target) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Dispatch Status']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Dispatch not found' };
  }

  const allowedFields = [
    'Dispatch Number', 'Dispatch Date', 'Transporter', 'Vehicle Number', 'LR Number',
    'Dispatch Qty', 'Dispatch Status', 'Dispatch Address', 'Prepared By',
    'Approved By', 'Remark', 'Invoice ID',
  ];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  const newStatus = safeUpdates['Dispatch Status'] || '';

  // Auto-fill Approved By if completing dispatch
  if (newStatus && newStatus.toLowerCase() === 'completed') {
    if (!safeUpdates['Approved By'] || !safeUpdates['Approved By'].trim()) {
      safeUpdates['Approved By'] = user || 'Admin';
    }
  }

  await updateRow(SHEET_NAMES.DISPATCH, rowIndex, safeUpdates);

  // Completing dispatch advances the common Order lifecycle → Delivery
  if (newStatus && newStatus.toLowerCase() === 'completed') {
    try {
      const rowObj = {};
      headerIndex.forEach(({ colIndex, original }) => {
        rowObj[original] = dataRows[rowIndex][colIndex];
      });
      const orderId = parseText(rowObj['Order ID']);
      const dispatchQty = parseNumberOrZero(rowObj['Dispatch Qty']);
      if (orderId) {
        const orderRows = await getRows(SHEET_NAMES.ORDERS);
        const orderRow = orderRows.find((r) => parseText(r['Order ID']) === orderId);
        const orderStatus = orderRow ? normalizeLifecycle(parseText(orderRow['Order Status'])) : '';
        if (orderStatus && !isTerminal(orderStatus) && assertTransition(orderStatus, LIFECYCLE.DELIVERY).ok) {
          await setOrderLifecycle(orderId, LIFECYCLE.DELIVERY, user);
        }
        // Idempotently create real Delivery record
        try {
          const existingList = await getDeliveries({ dispatchId });
          if (existingList.length === 0) {
            await createDelivery({ dispatchId }, user);
          }
        } catch (delErr) {
          console.warn('[dispatch] Could not create Delivery row:', delErr.message);
        }
        // Track dispatched qty on Order_Items (partial fulfillment).
        // Allocation logic unchanged; all rows are verified by Order Item ID
        // and written in ONE batched request (no full sheet re-read per item).
        if (dispatchQty > 0) {
          try {
            const items = await getOrderItems(orderId);
            let remaining = dispatchQty;
            const qtyUpdates = [];
            for (const item of items) {
              if (remaining <= 0) break;
              const ordered = item.requiredQty || item.orderedQty || 0;
              const already = item.dispatchedQty || 0;
              const maxForItem = Math.max(ordered - already, 0);
              const add = Math.min(remaining, maxForItem);
              if (add > 0) {
                qtyUpdates.push({
                  rowIndex: item.__rowIndex,
                  values: { 'Dispatched Qty': already + add },
                  expectedId: item.orderItemId,
                });
                remaining -= add;
              }
            }
            if (qtyUpdates.length > 0) {
              await updateRows(SHEET_NAMES.ORDER_ITEMS, qtyUpdates, { expectedIdColumn: 'Order Item ID' });
            }
          } catch (err) {
            console.warn('[dispatch] Could not update Dispatched Qty:', err.message);
          }
        }
      }
    } catch (err) {
      console.warn('[dispatch] Lifecycle transition failed:', err.message);
    }
  }

  logActivity({
    type: 'Dispatch Updated',
    user,
    message: `Dispatch ${dispatchId} updated`,
    meta: {
      entityType: 'Dispatch',
      department: 'Dispatch',
      entityId: dispatchId,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
    },
  });

  return { success: true, dispatchId };
}

export async function moveToDelivery(dispatchId, user = 'Admin') {
  const dispatchObj = await getDispatch(dispatchId);
  if (!dispatchObj) {
    return { success: false, error: 'Dispatch record not found' };
  }

  const orderId = dispatchObj.orderId;
  if (!orderId) {
    return { success: false, error: 'Order ID is missing on this dispatch record' };
  }

  // Idempotently advance Order lifecycle -> Delivery
  try {
    const orderRows = await getRows(SHEET_NAMES.ORDERS);
    const orderRow = orderRows.find((r) => parseText(r['Order ID']) === orderId);
    const currentOrderStatus = orderRow ? normalizeLifecycle(parseText(orderRow['Order Status'])) : '';

    if (currentOrderStatus !== LIFECYCLE.DELIVERY && currentOrderStatus !== LIFECYCLE.DELIVERED && currentOrderStatus !== LIFECYCLE.CLOSED) {
      await setOrderLifecycle(orderId, LIFECYCLE.DELIVERY, user, { force: true });
    }
  } catch (err) {
    console.warn('[dispatch] Could not set order lifecycle to Delivery:', err.message);
  }

  // Idempotently create Delivery record
  let deliveryId = '';
  try {
    const existingList = await getDeliveries({ dispatchId: dispatchObj.dispatchId });
    if (existingList.length === 0) {
      const createRes = await createDelivery({ dispatchId: dispatchObj.dispatchId }, user);
      if (createRes && createRes.deliveryId) {
        deliveryId = createRes.deliveryId;
      }
    } else {
      deliveryId = existingList[0].deliveryId;
    }
  } catch (err) {
    console.warn('[dispatch] Could not create Delivery record:', err.message);
  }

  logActivity({
    type: 'Order Moved to Delivery',
    user,
    message: `Order ${orderId} moved to Delivery stage from Dispatch ${dispatchObj.dispatchId}`,
    meta: { entityType: 'Dispatch', department: 'Dispatch', entityId: dispatchObj.dispatchId, orderId, deliveryId },
  });

  return {
    success: true,
    dispatchId: dispatchObj.dispatchId,
    orderId,
    deliveryId,
    orderLifecycle: 'Delivery',
  };
}
