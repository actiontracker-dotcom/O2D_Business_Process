import { readSheet, getRows, appendRows, updateRow } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { setOrderLifecycle, getOrderItems } from '@/lib/orders/ordersService';
import { createDispatch, getDispatches } from '@/lib/dispatch/dispatchService';
import { LIFECYCLE, normalizeLifecycle, isTerminal, assertTransition, filterByMasterOrLegacyStatus } from '@/lib/orders/orderLifecycle';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function serializePayment(row, lifecycleMap, customerMap) {
  const orderId = parseText(row['Order ID']);
  return {
    paymentId: parseText(row['Payment ID']),
    invoiceId: parseText(row['Invoice ID']),
    orderId,
    customerId: parseText(row['Customer ID']),
    customerName: orderId ? (customerMap?.get(orderId) || '') : '',
    invoiceAmount: parseNumber(row['Invoice Amount']),
    paymentAmount: parseNumber(row['Payment Amount']),
    paymentDate: normalizeExcelDate(row['Payment Date']) || parseText(row['Payment Date']) || '',
    paymentMode: parseText(row['Payment Mode']),
    transactionReference: parseText(row['Transaction Reference']),
    bank: parseText(row['Bank']),
    paymentStatus: parseText(row['Payment Status']) || 'Pending',
    verifiedBy: parseText(row['Verified By']),
    verificationDate: normalizeExcelDate(row['Verification Date']) || parseText(row['Verification Date']) || '',
    remark: parseText(row['Remark']),
    createdDate: normalizeExcelDate(row['Created Date']) || parseText(row['Created Date']) || '',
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

function serializeInvoice(row) {
  return {
    invoiceId: parseText(row['Invoice ID']),
    invoiceNumber: parseText(row['Invoice Number']),
    orderId: parseText(row['Order ID']),
    customerId: parseText(row['Customer ID']),
    totalInvoiceAmount: parseNumber(row['Total Invoice Amount']),
    invoiceStatus: parseText(row['Invoice Status']) || 'Draft',
  };
}

/**
 * Calculates payment status for an invoice based on its payments.
 * Returns { totalPaid, balance, paymentStatus }
 */
function calculatePaymentStatus(invoiceAmount, payments) {
  const totalPaid = payments.reduce((sum, p) => {
    if (parseText(p['Payment Status']).toLowerCase() === 'verified' ||
        parseText(p['Payment Status']).toLowerCase() === 'cleared') {
      return sum + parseNumberOrZero(p['Payment Amount']);
    }
    return sum;
  }, 0);

  const balance = Math.max(invoiceAmount - totalPaid, 0);
  let paymentStatus = 'Unpaid';
  if (totalPaid >= invoiceAmount && invoiceAmount > 0) {
    paymentStatus = 'Paid';
  } else if (totalPaid > 0) {
    paymentStatus = 'Partially Paid';
  }

  return { totalPaid, balance, paymentStatus };
}

export async function getPayments({ invoiceId, orderId, status } = {}) {
  const rows = await getRows(SHEET_NAMES.PAYMENTS);
  let list = rows.filter((r) => String(r['Payment ID'] || '').trim() !== '');

  if (invoiceId) {
    list = list.filter((r) => parseText(r['Invoice ID']) === invoiceId);
  }

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID']) === orderId);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['Payment Date'] || a['Created Date'] || '');
    const dateB = parseText(b['Payment Date'] || b['Created Date'] || '');
    return dateB.localeCompare(dateA);
  });

  const { lifecycleMap, customerMap } = await buildLifecycleMap(list.map((r) => parseText(r['Order ID'])));

  if (status) {
    const wanted = parseText(status).trim();
    list = filterByMasterOrLegacyStatus(
      list,
      wanted,
      (row) => lifecycleMap.get(parseText(row['Order ID'])) || '',
      (row) => parseText(row['Payment Status'])
    );
  }

  return list.map((row) => serializePayment(row, lifecycleMap, customerMap));
}

export async function getPayment(paymentId) {
  const rows = await getRows(SHEET_NAMES.PAYMENTS);
  const row = rows.find((r) => parseText(r['Payment ID']) === paymentId);
  if (!row) return null;
  const { lifecycleMap, customerMap } = await buildLifecycleMap([parseText(row['Order ID'])]);
  return serializePayment(row, lifecycleMap, customerMap);
}

/**
 * Returns payment summary for an invoice: totalPaid, balance, paymentStatus, and payment list.
 */
export async function getInvoicePaymentSummary(invoiceId) {
  const invoiceRows = await getRows(SHEET_NAMES.INVOICES);
  const invoiceRow = invoiceRows.find((r) => parseText(r['Invoice ID']) === invoiceId);
  if (!invoiceRow) return null;

  const invoice = serializeInvoice(invoiceRow);
  const paymentRows = await getRows(SHEET_NAMES.PAYMENTS);
  const invoicePayments = paymentRows.filter((r) => parseText(r['Invoice ID']) === invoiceId);

  const { totalPaid, balance, paymentStatus } = calculatePaymentStatus(
    invoice.totalInvoiceAmount || 0,
    invoicePayments
  );

  const { lifecycleMap, customerMap } = await buildLifecycleMap([invoice.orderId]);
  return {
    invoiceId: invoice.invoiceId,
    invoiceNumber: invoice.invoiceNumber,
    orderId: invoice.orderId,
    invoiceAmount: invoice.totalInvoiceAmount,
    totalPaid,
    balance,
    paymentStatus,
    orderLifecycle: lifecycleMap.get(invoice.orderId) || undefined,
    payments: invoicePayments.map((row) => serializePayment(row, lifecycleMap, customerMap)),
  };
}

export async function createPayment(invoiceId, paymentData, user = 'System') {
  const today = todaySheetDate();

  const invoiceRows = await getRows(SHEET_NAMES.INVOICES);
  const invoiceRow = invoiceRows.find((r) => parseText(r['Invoice ID']) === invoiceId);

  if (!invoiceRow) {
    return { success: false, error: 'Invoice not found' };
  }

  const invoice = serializeInvoice(invoiceRow);

  if (invoice.invoiceStatus.toLowerCase() === 'cancelled') {
    return { success: false, error: 'Cannot record payment for cancelled Invoice' };
  }

  const paymentAmount = parseNumberOrZero(paymentData.paymentAmount);
  if (paymentAmount <= 0) {
    return { success: false, error: 'Payment amount must be greater than zero' };
  }

  const paymentRows = await getRows(SHEET_NAMES.PAYMENTS);
  const invoicePayments = paymentRows.filter((r) => parseText(r['Invoice ID']) === invoiceId);
  const { totalPaid, balance } = calculatePaymentStatus(invoice.totalInvoiceAmount || 0, invoicePayments);

  if (paymentAmount > balance + 0.01) {
    return { success: false, error: `Payment amount (${paymentAmount}) exceeds outstanding balance (${balance})` };
  }

  const paymentId = await generateId(SHEET_NAMES.PAYMENTS);

  const paymentRow = {
    'Payment ID': paymentId,
    'Invoice ID': invoiceId,
    'Order ID': invoice.orderId,
    'Customer ID': invoice.customerId,
    'Invoice Amount': invoice.totalInvoiceAmount || 0,
    'Payment Amount': paymentAmount,
    'Payment Date': paymentData.paymentDate || today,
    'Payment Mode': paymentData.paymentMode || '',
    'Transaction Reference': paymentData.transactionReference || '',
    'Bank': paymentData.bank || '',
    'Payment Status': 'Pending',
    'Verified By': '',
    'Verification Date': '',
    'Remark': paymentData.remark || '',
  };

  await appendRows(SHEET_NAMES.PAYMENTS, [paymentRow]);

  logActivity({
    type: 'Payment Recorded',
    user,
    message: `Payment ${paymentId} recorded for Invoice ${invoice.invoiceNumber}, Amount ${paymentAmount}`,
    meta: { entityType: 'Payments', department: 'Billing', entityId: paymentId, invoiceId },
  });

  return {
    success: true,
    paymentId,
    invoiceId,
    paymentAmount,
    invoiceNumber: invoice.invoiceNumber,
  };
}

export async function updatePayment(paymentId, updates, user = 'System') {
  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.PAYMENTS, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Payment ID']) === paymentId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Payment Status']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Payment not found' };
  }

  const allowedFields = [
    'Payment Amount', 'Payment Date', 'Payment Mode', 'Transaction Reference',
    'Bank', 'Payment Status', 'Verified By', 'Verification Date', 'Remark',
  ];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  await updateRow(SHEET_NAMES.PAYMENTS, rowIndex, safeUpdates);

  const newStatus = safeUpdates['Payment Status'] || '';

  // Payment verification advances the common Order lifecycle → Dispatch
  if (newStatus && ['verified', 'cleared'].includes(newStatus.toLowerCase())) {
    try {
      const paymentRow = dataRows[rowIndex];
      const rowObj = {};
      headerIndex.forEach(({ colIndex, original }) => {
        rowObj[original] = paymentRow[colIndex];
      });
      const orderId = parseText(rowObj['Order ID']);
      if (orderId) {
        const orderRows = await getRows(SHEET_NAMES.ORDERS);
        const orderRow = orderRows.find((r) => parseText(r['Order ID']) === orderId);
        const orderStatus = orderRow ? normalizeLifecycle(parseText(orderRow['Order Status'])) : '';
        if (orderStatus && !isTerminal(orderStatus)) {
          const transition = assertTransition(orderStatus, LIFECYCLE.DISPATCH);
          if (transition.ok) {
            await setOrderLifecycle(orderId, LIFECYCLE.DISPATCH, user);
          }
        }
      }
    } catch (err) {
      console.warn('[payments] Lifecycle transition failed:', err.message);
    }
  }

  logActivity({
    type: 'Payment Updated',
    user,
    message: `Payment ${paymentId} updated`,
    meta: {
      entityType: 'Payments',
      department: 'Billing',
      entityId: paymentId,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
    },
  });

  return { success: true, paymentId };
}

/**
 * After payment verification, ensure exactly one Dispatch work item exists
 * for the linked Order. Idempotent: never creates a second Dispatch for the
 * same Order ID. Uses existing createDispatch (Dispatch sheet + generateId).
 */
async function ensureDispatchAfterPaymentVerify({ orderId, invoiceId, paymentId, user }) {
  if (!orderId) {
    return {
      created: false,
      skipped: true,
      reason: 'Payment is not linked to an Order ID — Dispatch was not created.',
    };
  }

  try {
    const existingList = await getDispatches({ orderId });
    if (existingList.length > 0) {
      const existing = existingList[0];
      return {
        created: false,
        existing: true,
        dispatchId: existing.dispatchId,
        dispatchNumber: existing.dispatchNumber || '',
        dispatchStatus: existing.dispatchStatus,
        reason: `Dispatch already exists for Order ${orderId}.`,
      };
    }

    let dispatchQty = 0;
    try {
      const items = await getOrderItems(orderId);
      dispatchQty = items.reduce((sum, item) => sum + (item.requiredQty || item.orderedQty || 0), 0);
    } catch {
      dispatchQty = 0;
    }

    if (dispatchQty <= 0) {
      return {
        created: false,
        failed: true,
        reason: `Cannot create Dispatch for Order ${orderId}: total order quantity is 0.`,
      };
    }

    const result = await createDispatch({
      orderId,
      invoiceId: invoiceId || '',
      dispatchQty,
      remark: paymentId ? `Auto-created on payment verification (${paymentId})` : 'Auto-created on payment verification',
    }, user);

    if (!result.success) {
      return {
        created: false,
        failed: true,
        reason: (result.errors || []).join('; ') || 'Dispatch creation failed.',
      };
    }

    return {
      created: true,
      dispatchId: result.dispatchId,
      dispatchNumber: result.dispatchNumber || '',
      dispatchStatus: 'Pending',
    };
  } catch (err) {
    return {
      created: false,
      failed: true,
      reason: err.message || 'Dispatch creation failed.',
    };
  }
}

/**
 * Dedicated payment verification action.
 * Sets Payment Status = Verified (with Verified By / Verification Date),
 * advances the Order lifecycle Payment → Dispatch, then ensures a Dispatch
 * record exists (idempotent — never duplicates Dispatch rows).
 */
export async function verifyPayment(paymentId, user = 'System', { remark } = {}) {
  const today = todaySheetDate();
  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.PAYMENTS, { forceRefresh: true });

  let rowIndex = -1;
  let rowObj = null;
  for (let i = 0; i < dataRows.length; i++) {
    const obj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      obj[original] = dataRows[i][colIndex];
    });
    if (parseText(obj['Payment ID']) === paymentId) {
      rowIndex = i;
      rowObj = obj;
      break;
    }
  }

  if (rowIndex === -1 || !rowObj) {
    return { success: false, error: 'Payment not found' };
  }

  const orderId = parseText(rowObj['Order ID']);
  const invoiceId = parseText(rowObj['Invoice ID']);
  const currentStatus = parseText(rowObj['Payment Status']) || 'Pending';

  // Idempotent re-verify: payment already verified/cleared — ensure Dispatch exists.
  if (['verified', 'cleared'].includes(currentStatus.toLowerCase())) {
    let dispatchInfo = null;
    if (orderId) {
      dispatchInfo = await ensureDispatchAfterPaymentVerify({ orderId, invoiceId, paymentId, user });
    } else {
      dispatchInfo = {
        created: false,
        skipped: true,
        reason: 'Payment is not linked to an Order ID — Dispatch was not created.',
      };
    }
    return {
      success: true,
      paymentId,
      orderId,
      invoiceId,
      alreadyVerified: true,
      orderLifecycle: orderId ? LIFECYCLE.DISPATCH : undefined,
      dispatch: dispatchInfo,
    };
  }

  if (currentStatus.toLowerCase() === 'rejected') {
    return { success: false, error: 'Cannot verify a rejected payment' };
  }

  if (orderId) {
    const orderRows = await getRows(SHEET_NAMES.ORDERS);
    const orderRow = orderRows.find((r) => parseText(r['Order ID']) === orderId);
    if (!orderRow) return { success: false, error: 'Related Order not found' };
    const orderStatus = normalizeLifecycle(parseText(orderRow['Order Status']));
    if (isTerminal(orderStatus)) {
      return { success: false, error: `Order is ${orderStatus}` };
    }
    const transition = assertTransition(orderStatus, LIFECYCLE.DISPATCH);
    if (!transition.ok) {
      return { success: false, error: transition.error };
    }
  }

  const updates = {
    'Payment Status': 'Verified',
    'Verified By': user,
    'Verification Date': today,
  };
  if (remark !== undefined) updates['Remark'] = remark;

  await updateRow(SHEET_NAMES.PAYMENTS, rowIndex, updates, {
    expectedIdColumn: 'Payment ID',
    expectedId: paymentId,
  });

  if (orderId) {
    const life = await setOrderLifecycle(orderId, LIFECYCLE.DISPATCH, user);
    if (!life.success) {
      return { success: false, error: life.error };
    }
  }

  logActivity({
    type: 'Payment Verified',
    user,
    message: `Payment ${paymentId} verified${orderId ? ` for Order ${orderId}` : ''}`,
    meta: {
      entityType: 'Payments',
      department: 'Accounts',
      entityId: paymentId,
      orderId,
      oldStatus: currentStatus,
      newStatus: 'Verified',
    },
  });

  // Create Dispatch work item after lifecycle is Dispatch (or warn if no Order ID).
  const dispatchInfo = await ensureDispatchAfterPaymentVerify({ orderId, invoiceId, paymentId, user });

  if (dispatchInfo?.created) {
    logActivity({
      type: 'Dispatch Created',
      user,
      message: `Dispatch ${dispatchInfo.dispatchId} auto-created after payment verification of ${paymentId} for Order ${orderId}`,
      meta: {
        entityType: 'Dispatch',
        department: 'Dispatch',
        entityId: dispatchInfo.dispatchId,
        orderId,
        paymentId,
      },
    });
  }

  return {
    success: true,
    paymentId,
    orderId,
    invoiceId,
    orderLifecycle: orderId ? LIFECYCLE.DISPATCH : undefined,
    dispatch: dispatchInfo,
  };
}
