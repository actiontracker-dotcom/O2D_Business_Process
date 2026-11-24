import { readSheet, getRows, appendRows, updateRow, updateRows, invalidateAllSheetsCache } from '@/lib/googleSheets/googleSheetsService';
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
  const orderId = parseText(row['Order ID'] || row['order id']);
  return {
    dispatchId: parseText(row['Dispatch ID'] || row['dispatch id']),
    orderId,
    invoiceId: parseText(row['Invoice ID'] || row['invoice id']),
    dispatchNumber: parseText(row['Dispatch Number'] || row['dispatch number'] || row['Dispatch No']),
    dispatchDate: normalizeExcelDate(row['Dispatch Date'] || row['dispatch date']) || parseText(row['Dispatch Date'] || row['dispatch date']) || '',
    customerId: parseText(row['Customer ID'] || row['customer id']),
    customerName: parseText(row['Customer Name'] || row['customer name']) || (orderId ? (customerMap?.get(orderId) || '') : '') || '',
    transporter: parseText(row['Transporter'] || row['transporter']),
    vehicleNumber: parseText(row['Vehicle Number'] || row['vehicle number']),
    lrNumber: parseText(row['LR Number'] || row['lr number'] || row['LR No']),
    dispatchQty: parseNumberOrZero(row['Dispatch Qty'] || row['dispatch qty']),
    dispatchStatus: parseText(row['Dispatch Status'] || row['dispatch status']) || 'Pending',
    dispatchAddress: parseText(row['Dispatch Address'] || row['dispatch address']),
    preparedBy: parseText(row['Prepared By'] || row['prepared by']),
    approvedBy: parseText(row['Approved By'] || row['approved by']),
    remark: parseText(row['Remark'] || row['remark']),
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
    const rows = await getRows(SHEET_NAMES.ORDERS);
    const wanted = new Set(ids);
    for (const rowObj of rows) {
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
  let list = [];
  try {
    const rows = await getRows(SHEET_NAMES.DISPATCH);
    list = rows.filter((r) => parseText(r['Dispatch ID'] || r['dispatch id']).trim() !== '');
  } catch (err) {
    console.warn('[dispatch] Could not read Dispatch sheet:', err.message);
    return [];
  }

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID'] || r['order id']) === orderId);
  }

  if (invoiceId) {
    list = list.filter((r) => parseText(r['Invoice ID'] || r['invoice id']) === invoiceId);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['Dispatch Date'] || a['dispatch date'] || '');
    const dateB = parseText(b['Dispatch Date'] || b['dispatch date'] || '');
    return dateB.localeCompare(dateA);
  });

  const { lifecycleMap, customerMap } = await buildLifecycleMap(list.map((r) => parseText(r['Order ID'] || r['order id'])));

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'active dispatch' || wanted === 'dispatch') {
      list = list.filter((row) => {
        const oid = parseText(row['Order ID'] || row['order id']);
        const lc = String(lifecycleMap.get(oid) || '').trim().toLowerCase();
        const st = String(parseText(row['Dispatch Status'] || row['dispatch status']) || '').trim().toLowerCase();
        return lc === 'dispatch' || st === 'pending';
      });
    } else if (wanted === 'all' || wanted === 'all dispatch' || wanted === 'history') {
      // Return all dispatches without filtering by stage
    } else {
      list = filterByMasterOrLegacyStatus(
        list,
        wanted,
        (row) => lifecycleMap.get(parseText(row['Order ID'] || row['order id'])) || '',
        (row) => parseText(row['Dispatch Status'] || row['dispatch status'])
      );
    }
  }

  return list.map((row) => serializeDispatch(row, lifecycleMap, customerMap));
}

export async function getDispatchesPage({ status, search, customer, transporter, dispatchStatus, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const allDispatches = await getDispatches({ status });
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  const filtered = allDispatches.filter((d) => {
    try {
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
    } catch {
      return false;
    }
  });

  const total = filtered.length;
  const safeLimit = Math.min(Math.max(Number.parseInt(limit ?? 20, 10) || 20, 1), 100);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(Number.parseInt(page ?? 1, 10) || 1, 1), totalPages);
  const start = (safePage - 1) * safeLimit;

  let engine = null;
  try {
    engine = await getFinancialSummaryEngine();
  } catch (err) {
    console.warn('[dispatch] Could not load financial summary engine:', err.message);
  }

  const rawSliced = filtered.slice(start, start + safeLimit);
  const data = rawSliced.map((d) => {
    let finSummary = { status: 'UNPAID', outstandingAmount: 0, label: 'Unpaid' };
    if (engine) {
      try {
        finSummary = d.invoiceId
          ? engine.getInvoiceFinancialSummary(d.invoiceId)
          : engine.getOrderFinancialSummary(d.orderId);
      } catch (_) {}
    }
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
  let rows = [];
  try {
    rows = await getRows(SHEET_NAMES.DISPATCH);
  } catch {
    return null;
  }
  let row = rows.find((r) => {
    const id = parseText(r['Dispatch ID'] || r['dispatch id']).toLowerCase();
    const num = parseText(r['Dispatch Number'] || r['dispatch number'] || r['Dispatch No']).toLowerCase();
    return id === target || num === target;
  });

  // Fallback: If not found in memory cache, force-refresh sheet cache to ensure newly created dispatches are found!
  if (!row) {
    try {
      rows = await getRows(SHEET_NAMES.DISPATCH, { forceRefresh: true });
      row = rows.find((r) => {
        const id = parseText(r['Dispatch ID'] || r['dispatch id']).toLowerCase();
        const num = parseText(r['Dispatch Number'] || r['dispatch number'] || r['Dispatch No']).toLowerCase();
        return id === target || num === target;
      });
    } catch { /* ignore */ }
  }

  if (!row) return null;
  const orderId = parseText(row['Order ID'] || row['order id']);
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

  let orderRow = null;
  try {
    const rows = await getRows(SHEET_NAMES.ORDERS);
    orderRow = rows.find((r) => parseText(r['Order ID'] || r['order id']) === orderId);
  } catch { /* omit */ }

  if (!orderRow) {
    return { eligible: false, errors: ['Order not found'] };
  }

  const order = {
    orderId: parseText(orderRow['Order ID'] || orderRow['order id']),
    orderNumber: parseText(orderRow['Order Number'] || orderRow['order number']),
    customerId: parseText(orderRow['Customer ID'] || orderRow['customer id']),
    customerName: parseText(orderRow['Customer Name'] || orderRow['customer name']),
    orderStatus: normalizeLifecycle(parseText(orderRow['Order Status'] || orderRow['order status'])),
    currentStage: stageForStatus(parseText(orderRow['Order Status'] || orderRow['order status'])),
    totalOrderAmount: parseNumberOrZero(orderRow['Total Order Amount'] || orderRow['total order amount']),
  };

  if (isTerminal(order.orderStatus)) {
    errors.push(`Cannot dispatch a ${order.orderStatus} Order`);
  } else if (order.orderStatus !== LIFECYCLE.DISPATCH) {
    // Dispatch is only available once the workflow reaches the Dispatch stage
    errors.push(`Order lifecycle is "${order.orderStatus}" — dispatch is only available at the Dispatch stage.`);
  }

  if (invoiceId) {
    try {
      const invoiceRows = await getRows(SHEET_NAMES.INVOICES);
      const invoiceRow = invoiceRows.find((r) => parseText(r['Invoice ID'] || r['invoice id']) === invoiceId);

      if (!invoiceRow) {
        errors.push('Invoice not found');
      } else {
        const invStatus = parseText(invoiceRow['Invoice Status'] || invoiceRow['invoice status']);
        if (invStatus.toLowerCase() === 'cancelled') {
          errors.push('Cannot dispatch against a cancelled Invoice');
        }
      }
    } catch { /* omit */ }
  }

  try {
    const dispatchRows = await getRows(SHEET_NAMES.DISPATCH);
    const existingDispatches = dispatchRows.filter((r) => parseText(r['Order ID'] || r['order id']) === orderId);
    if (existingDispatches.length > 0) {
      const pendingDispatch = existingDispatches.find((r) =>
        parseText(r['Dispatch Status'] || r['dispatch status']).toLowerCase() !== 'completed' &&
        parseText(r['Dispatch Status'] || r['dispatch status']).toLowerCase() !== 'cancelled'
      );
      if (pendingDispatch) {
        errors.push(`Order already has a pending Dispatch: ${parseText(pendingDispatch['Dispatch ID'] || pendingDispatch['dispatch id'])}`);
      }
    }
  } catch { /* omit */ }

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
  invalidateAllSheetsCache();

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
    const id = parseText(rowObj['Dispatch ID'] || rowObj['dispatch id']).toLowerCase();
    const num = parseText(rowObj['Dispatch Number'] || rowObj['dispatch number'] || rowObj['Dispatch No']).toLowerCase();
    if (id === target || num === target) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Dispatch Status'] || rowObj['dispatch status']) || '';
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
  invalidateAllSheetsCache();

  // Completing dispatch advances the common Order lifecycle → Delivery
  if (newStatus && newStatus.toLowerCase() === 'completed') {
    try {
      const rowObj = {};
      headerIndex.forEach(({ colIndex, original }) => {
        rowObj[original] = dataRows[rowIndex][colIndex];
      });
      const orderId = parseText(rowObj['Order ID'] || rowObj['order id']);
      const dispatchQty = parseNumberOrZero(rowObj['Dispatch Qty'] || rowObj['dispatch qty']);
      if (orderId) {
        const orderRows = await getRows(SHEET_NAMES.ORDERS);
        const orderRow = orderRows.find((r) => parseText(r['Order ID'] || r['order id']) === orderId);
        const orderStatus = orderRow ? normalizeLifecycle(parseText(orderRow['Order Status'] || orderRow['order status'])) : '';
        if (orderStatus && !isTerminal(orderStatus) && assertTransition(orderStatus, LIFECYCLE.DELIVERY).ok) {
          await setOrderLifecycle(orderId, LIFECYCLE.DELIVERY, user, { force: true });
        }
        invalidateAllSheetsCache();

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

  // 1. Mark Dispatch Status as 'Completed' if it's currently Pending
  if ((dispatchObj.dispatchStatus || '').toLowerCase() !== 'completed') {
    const updateRes = await updateDispatch(
      dispatchObj.dispatchId,
      { 'Dispatch Status': 'Completed', 'Approved By': user },
      user
    );
    if (!updateRes.success) {
      console.warn('[dispatch] Could not set dispatch status to Completed:', updateRes.error);
    }
  }

  // 2. Advance Order lifecycle -> Delivery
  try {
    const orderRows = await getRows(SHEET_NAMES.ORDERS);
    const orderRow = orderRows.find((r) => parseText(r['Order ID'] || r['order id']) === orderId);
    const currentOrderStatus = orderRow ? normalizeLifecycle(parseText(orderRow['Order Status'] || orderRow['order status'])) : '';

    if (currentOrderStatus !== LIFECYCLE.DELIVERY && currentOrderStatus !== LIFECYCLE.DELIVERED && currentOrderStatus !== LIFECYCLE.CLOSED) {
      await setOrderLifecycle(orderId, LIFECYCLE.DELIVERY, user, { force: true });
    }
  } catch (err) {
    console.warn('[dispatch] Could not set order lifecycle to Delivery:', err.message);
  }

  invalidateAllSheetsCache();

  // 3. Idempotently create Delivery record
  let deliveryId = '';
  try {
    const existingList = await getDeliveries({ dispatchId: dispatchObj.dispatchId });
    if (existingList.length === 0) {
      const createRes = await createDelivery({ dispatchId: dispatchObj.dispatchId }, user);
      if (createRes && createRes.deliveryId) {
        deliveryId = createRes.deliveryId;
      } else if (createRes && !createRes.success) {
        console.warn('[dispatch] createDelivery returned errors:', createRes.errors);
      }
    } else {
      deliveryId = existingList[0].deliveryId;
    }
  } catch (err) {
    console.warn('[dispatch] Could not create Delivery record:', err.message);
  }

  invalidateAllSheetsCache();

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
