import { readSheet, getRows, appendRows, updateRow, updateRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { setOrderLifecycle, getOrders, getOrderItems } from '@/lib/orders/ordersService';
import { LIFECYCLE, normalizeLifecycle, isTerminal, assertTransition, lifecycleAfterDelivery, filterByMasterOrLegacyStatus, stageForStatus } from '@/lib/orders/orderLifecycle';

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
    customerName: orderId ? (customerMap?.get(orderId) || '') : '',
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
    const rows = await getRows(SHEET_NAMES.ORDERS);
    const wanted = new Set(ids);
    for (const r of rows) {
      const oid = parseText(r['Order ID']);
      if (oid && wanted.has(oid)) {
        lifecycleMap.set(oid, normalizeLifecycle(parseText(r['Order Status'])));
        const cname = parseText(r['Customer Name']);
        if (cname) customerMap.set(oid, cname);
      }
    }
  } catch { /* omit */ }
  return { lifecycleMap, customerMap };
}

export async function getDispatches({ status, orderId, invoiceId } = {}) {
  const rows = await getRows(SHEET_NAMES.DISPATCH);
  let list = rows.filter((r) => String(r['Dispatch ID'] || '').trim() !== '');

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
    const wanted = parseText(status).trim();
    list = filterByMasterOrLegacyStatus(
      list,
      wanted,
      (row) => lifecycleMap.get(parseText(row['Order ID'])) || '',
      (row) => parseText(row['Dispatch Status'])
    );
  }

  return list.map((row) => serializeDispatch(row, lifecycleMap, customerMap));
}

export async function getDispatch(dispatchId) {
  const rows = await getRows(SHEET_NAMES.DISPATCH);
  const row = rows.find((r) => parseText(r['Dispatch ID']) === dispatchId);
  if (!row) return null;
  const { lifecycleMap, customerMap } = await buildLifecycleMap([parseText(row['Order ID'])]);
  return serializeDispatch(row, lifecycleMap, customerMap);
}

export async function checkDispatchEligibility(orderId, invoiceId) {
  const errors = [];

  if (!orderId) {
    return { eligible: false, errors: ['Order ID is required'] };
  }

  const orderRows = await getRows(SHEET_NAMES.ORDERS);
  const orderRow = orderRows.find((r) => parseText(r['Order ID']) === orderId);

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

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Dispatch ID']) === dispatchId) {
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

  await updateRow(SHEET_NAMES.DISPATCH, rowIndex, safeUpdates);

  const newStatus = safeUpdates['Dispatch Status'] || '';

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
