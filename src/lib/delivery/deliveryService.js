import { readSheet, getRows, appendRows, updateRow, updateRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { setOrderLifecycle, getOrderItems } from '@/lib/orders/ordersService';
import { LIFECYCLE, normalizeLifecycle, isTerminal, filterByMasterOrLegacyStatus } from '@/lib/orders/orderLifecycle';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';
import { triggerEmailNotification, EMAIL_EVENTS } from '@/lib/email/emailService';
import { getFinancialSummaryEngine } from '@/lib/payments/financialSummaryService';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function serializeDelivery(row, lifecycleMap, customerMap) {
  const orderId = parseText(row['Order ID']);
  return {
    deliveryId: parseText(row['Delivery ID']),
    orderId,
    dispatchId: parseText(row['Dispatch ID']),
    customerId: parseText(row['Customer ID']),
    customerName: parseText(row['Customer Name']) || (orderId ? (customerMap?.get(orderId) || '') : '') || '',
    deliveryDate: normalizeExcelDate(row['Delivery Date']) || parseText(row['Delivery Date']) || '',
    receivedBy: parseText(row['Received By']),
    receiverContact: parseText(row['Receiver Contact']),
    podNumber: parseText(row['POD Number']),
    podFile: parseText(row['POD File']),
    deliveryStatus: parseText(row['Delivery Status']) || 'Pending',
    deliveryRemark: parseText(row['Delivery Remark']),
    verifiedBy: parseText(row['Verified By']),
    verificationDate: normalizeExcelDate(row['Verification Date']) || parseText(row['Verification Date']) || '',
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

function serializeDispatch(row) {
  return {
    dispatchId: parseText(row['Dispatch ID']),
    orderId: parseText(row['Order ID']),
    invoiceId: parseText(row['Invoice ID']),
    customerId: parseText(row['Customer ID']),
    dispatchStatus: parseText(row['Dispatch Status']) || 'Pending',
    dispatchQty: parseNumber(row['Dispatch Qty']),
  };
}

function serializeDocument(row) {
  return {
    documentId: parseText(row['Document ID']),
    entityType: parseText(row['Entity Type']),
    entityId: parseText(row['Entity ID']),
    orderId: parseText(row['Order ID']),
    documentType: parseText(row['Document Type']),
    documentNumber: parseText(row['Document Number']),
    documentDate: normalizeExcelDate(row['Document Date']) || parseText(row['Document Date']) || '',
    fileUrl: parseText(row['File URL']),
    uploadedBy: parseText(row['Uploaded By']),
    uploadedDate: normalizeExcelDate(row['Uploaded Date']) || parseText(row['Uploaded Date']) || '',
    remark: parseText(row['Remark']),
    status: parseText(row['Status']) || 'Active',
  };
}

export async function getDeliveries({ status, orderId, dispatchId } = {}) {
  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.DELIVERY);
  const rows = dataRows.map((r) => {
    const obj = {};
    headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
      if (original) obj[original] = r[colIndex];
      if (baseNormalized) obj[baseNormalized] = r[colIndex];
    });
    return obj;
  });
  let list = rows.filter((r) => String(r['Delivery ID'] || r['delivery id'] || '').trim() !== '');

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID']) === orderId);
  }

  if (dispatchId) {
    list = list.filter((r) => parseText(r['Dispatch ID']) === dispatchId);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['Delivery Date'] || '');
    const dateB = parseText(b['Delivery Date'] || '');
    return dateB.localeCompare(dateA);
  });

  const { lifecycleMap, customerMap } = await buildLifecycleMap(list.map((r) => parseText(r['Order ID'])));

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'active delivery' || wanted === 'delivery') {
      list = list.filter((row) => {
        const lc = String(lifecycleMap.get(parseText(row['Order ID'])) || '').trim().toLowerCase();
        const st = String(parseText(row['Delivery Status']) || '').trim().toLowerCase();
        return lc === 'delivery' || st === 'pending';
      });
    } else if (wanted === 'completed' || wanted === 'delivered' || wanted === 'completed history') {
      list = list.filter((row) => {
        const lc = String(lifecycleMap.get(parseText(row['Order ID'])) || '').trim().toLowerCase();
        const st = String(parseText(row['Delivery Status']) || '').trim().toLowerCase();
        return lc === 'delivered' || st === 'completed' || st === 'verified';
      });
    } else if (wanted === 'all' || wanted === 'all delivery' || wanted === 'history') {
      // Return all deliveries without filtering by stage
    } else {
      list = filterByMasterOrLegacyStatus(
        list,
        wanted,
        (row) => lifecycleMap.get(parseText(row['Order ID'])) || '',
        (row) => parseText(row['Delivery Status'])
      );
    }
  }

  return list.map((row) => serializeDelivery(row, lifecycleMap, customerMap));
}

export async function getDeliveriesPage({ status, search, customer, deliveryStatus, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const allDeliveries = await getDeliveries({ status });
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  const filtered = allDeliveries.filter((dlv) => {
    if (search) {
      const term = String(search).trim().toLowerCase();
      if (term) {
        const searchable = [
          dlv.deliveryId,
          dlv.orderId,
          dlv.dispatchId,
          dlv.customerId,
          dlv.customerName,
          dlv.receivedBy,
          dlv.receiverContact,
          dlv.podNumber,
          dlv.deliveryRemark,
        ]
          .join(' ')
          .toLowerCase();
        if (!searchable.includes(term)) return false;
      }
    }

    if (customer) {
      const term = String(customer).trim().toLowerCase();
      if (term && !(dlv.customerName || '').toLowerCase().includes(term) && !(dlv.customerId || '').toLowerCase().includes(term)) {
        return false;
      }
    }

    if (deliveryStatus && (dlv.deliveryStatus || '').toLowerCase() !== deliveryStatus.toLowerCase()) {
      return false;
    }

    if (!isDateInRange(dlv.deliveryDate || dlv.verificationDate, dateFrom, dateTo)) {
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
    const finSummary = engine.getOrderFinancialSummary(d.orderId);
    return {
      ...d,
      financialSummary: finSummary,
    };
  });

  const customers = [...new Set(allDeliveries.map((d) => d.customerName).filter(Boolean))];
  const statuses = [...new Set(allDeliveries.map((d) => d.deliveryStatus).filter(Boolean))];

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
      statuses,
    },
  };
}

export async function getDelivery(deliveryId) {
  if (!deliveryId) return null;
  const target = String(deliveryId).trim().toLowerCase();
  const rows = await getRows(SHEET_NAMES.DELIVERY);
  const row = rows.find((r) => {
    const id = parseText(r['Delivery ID']).toLowerCase();
    const num = parseText(r['Delivery Number']).toLowerCase();
    return id === target || num === target;
  });
  if (!row) return null;
  const orderId = parseText(row['Order ID']);
  const { lifecycleMap, customerMap } = await buildLifecycleMap([orderId]);
  const delivery = serializeDelivery(row, lifecycleMap, customerMap);
  let items = [];
  if (orderId) {
    try {
      items = await getOrderItems(orderId);
    } catch { /* omit */ }
  }
  return { ...delivery, items };
}

export async function checkDeliveryEligibility(dispatchId) {
  const errors = [];

  if (!dispatchId) {
    return { eligible: false, errors: ['Dispatch ID is required'] };
  }

  const dispatchRows = await getRows(SHEET_NAMES.DISPATCH);
  const dispatchRow = dispatchRows.find((r) => parseText(r['Dispatch ID']) === dispatchId);

  if (!dispatchRow) {
    return { eligible: false, errors: ['Dispatch not found'] };
  }

  const dispatch = serializeDispatch(dispatchRow);

  if (dispatch.dispatchStatus.toLowerCase() === 'cancelled') {
    errors.push('Cannot create delivery for a cancelled Dispatch');
  }

  // Delivery requires the dispatch to be completed (workflow reached Delivery)
  if (dispatch.dispatchStatus.toLowerCase() !== 'completed') {
    errors.push('Dispatch must be Completed before Delivery can be created');
  }

  // Order lifecycle must be at Delivery (or later active batch stage)
  const orderId = parseText(dispatchRow['Order ID']);
  if (orderId) {
    try {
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
      if (orderRow) {
        const orderStatus = normalizeLifecycle(parseText(orderRow['Order Status'] || orderRow['order status']));
        if (isTerminal(orderStatus)) {
          errors.push(`Order is ${orderStatus}`);
        } else if (orderStatus !== LIFECYCLE.DELIVERY) {
          errors.push(`Order lifecycle is "${orderStatus}" — delivery is only available at the Delivery stage.`);
        }
      }
    } catch { /* order check best-effort */ }
  }

  const deliveryRows = await getRows(SHEET_NAMES.DELIVERY);
  const existingDeliveries = deliveryRows.filter((r) => parseText(r['Dispatch ID']) === dispatchId);

  if (existingDeliveries.length > 0) {
    const pendingDelivery = existingDeliveries.find((d) =>
      parseText(d['Delivery Status']).toLowerCase() !== 'completed' &&
      parseText(d['Delivery Status']).toLowerCase() !== 'cancelled'
    );
    if (pendingDelivery) {
      errors.push(`Dispatch already has a pending Delivery: ${parseText(pendingDelivery['Delivery ID'])}`);
    }
  }

  return {
    eligible: errors.length === 0,
    errors,
    dispatch,
  };
}

export async function createDelivery(deliveryData, user = 'System') {
  const today = todaySheetDate();

  const dispatchId = deliveryData.dispatchId;

  const eligibility = await checkDeliveryEligibility(dispatchId);
  if (!eligibility.eligible) {
    return { success: false, errors: eligibility.errors };
  }

  const dispatch = eligibility.dispatch;

  const deliveryId = await generateId(SHEET_NAMES.DELIVERY);

  const deliveryRow = {
    'Delivery ID': deliveryId,
    'Order ID': dispatch.orderId,
    'Dispatch ID': dispatchId,
    'Customer ID': dispatch.customerId || '',
    'Delivery Date': deliveryData.deliveryDate || today,
    'Received By': deliveryData.receivedBy || '',
    'Receiver Contact': deliveryData.receiverContact || '',
    'POD Number': deliveryData.podNumber || '',
    'POD File': deliveryData.podFile || '',
    'Delivery Status': 'Pending',
    'Delivery Remark': deliveryData.deliveryRemark || '',
    'Verified By': '',
    'Verification Date': '',
  };

  await appendRows(SHEET_NAMES.DELIVERY, [deliveryRow]);

  if (deliveryData.podFile) {
    const docId = await generateId(SHEET_NAMES.DOCUMENTS);
    const docRow = {
      'Document ID': docId,
      'Entity Type': 'Delivery',
      'Entity ID': deliveryId,
      'Order ID': dispatch.orderId,
      'Document Type': 'POD',
      'Document Number': deliveryData.podNumber || '',
      'Document Date': today,
      'File URL': deliveryData.podFile,
      'Uploaded By': user,
      'Uploaded Date': today,
      'Remark': `POD for Delivery ${deliveryId}`,
      'Status': 'Active',
    };
    await appendRows(SHEET_NAMES.DOCUMENTS, [docRow]);

    logActivity({
      type: 'POD Uploaded',
      user,
      message: `POD uploaded for Delivery ${deliveryId}`,
      meta: { entityType: 'Delivery', department: 'Delivery', entityId: deliveryId, orderId: dispatch.orderId },
    });
  }

  logActivity({
    type: 'Delivery Created',
    user,
    message: `Delivery ${deliveryId} created for Dispatch ${dispatchId}, Order ${dispatch.orderId}`,
    meta: { entityType: 'Delivery', department: 'Delivery', entityId: deliveryId, dispatchId, orderId: dispatch.orderId },
  });

  triggerEmailNotification({
    event: EMAIL_EVENTS.DELIVERY_CREATED,
    orderId: dispatch.orderId,
    previousStage: 'Dispatch',
    newStage: 'Delivery',
    recordData: {
      id: deliveryId,
      customerName: dispatch.customerName,
      orderStatus: 'Delivery',
    },
    extraDetails: { user, recordId: deliveryId },
  });

  return {
    success: true,
    deliveryId,
    dispatchId,
    orderId: dispatch.orderId,
    customerId: dispatch.customerId,
  };
}

export async function updateDelivery(deliveryId, updates, user = 'System') {
  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.DELIVERY, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Delivery ID']) === deliveryId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Delivery Status']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Delivery not found' };
  }

  const allowedFields = [
    'Delivery Date', 'Received By', 'Receiver Contact', 'POD Number', 'POD File',
    'Delivery Status', 'Delivery Remark', 'Verified By', 'Verification Date',
  ];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  const newStatus = safeUpdates['Delivery Status'] || oldStatus || '';

  // Auto-fill Verified By and Verification Date if completing delivery
  if (newStatus && ['completed', 'verified'].includes(newStatus.toLowerCase())) {
    if (!safeUpdates['Verified By'] || !safeUpdates['Verified By'].trim()) {
      safeUpdates['Verified By'] = user || 'Admin';
    }
    if (!safeUpdates['Verification Date'] || !safeUpdates['Verification Date'].trim()) {
      safeUpdates['Verification Date'] = todaySheetDate();
    }
  }

  await updateRow(SHEET_NAMES.DELIVERY, rowIndex, safeUpdates);

  if (updates['POD File']) {
    const docId = await generateId(SHEET_NAMES.DOCUMENTS);
    const docRow = {
      'Document ID': docId,
      'Entity Type': 'Delivery',
      'Entity ID': deliveryId,
      'Order ID': '',
      'Document Type': 'POD',
      'Document Number': updates['POD Number'] || '',
      'Document Date': todaySheetDate(),
      'File URL': updates['POD File'],
      'Uploaded By': user,
      'Uploaded Date': todaySheetDate(),
      'Remark': `POD uploaded for Delivery ${deliveryId}`,
      'Status': 'Active',
    };
    await appendRows(SHEET_NAMES.DOCUMENTS, [docRow]);

    logActivity({
      type: 'POD Uploaded',
      user,
      message: `POD uploaded for Delivery ${deliveryId}`,
      meta: { entityType: 'Delivery', department: 'Delivery', entityId: deliveryId },
    });
  }

  const completing = ['completed', 'verified'].includes(String(newStatus).toLowerCase());
  const wasCompleted = ['completed', 'verified'].includes(String(oldStatus).toLowerCase());
  const wasCancelled = String(oldStatus).toLowerCase() === 'cancelled';

  // Completing delivery: Delivery Status = Completed AND Order → Delivered.
  // Both must persist; order failure is reported (no silent success).
  if (completing && !wasCancelled) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[rowIndex][colIndex];
    });
    const orderId = parseText(rowObj['Order ID']);
    const dispatchId = parseText(rowObj['Dispatch ID']);

    // Credit delivered qty only on the first transition into Completed (idempotent).
    // Allocation logic unchanged; all rows are verified by Order Item ID
    // and written in ONE batched request (no full sheet re-read per item).
    if (!wasCompleted && orderId && dispatchId) {
      try {
        const dispatchRows = await getRows(SHEET_NAMES.DISPATCH);
        const dRow = dispatchRows.find((r) => parseText(r['Dispatch ID']) === dispatchId);
        const deliveryQty = dRow ? parseNumberOrZero(dRow['Dispatch Qty']) : 0;
        if (deliveryQty > 0) {
          const items = await getOrderItems(orderId);
          let remaining = deliveryQty;
          const qtyUpdates = [];
          for (const item of items) {
            if (remaining <= 0) break;
            const ordered = item.requiredQty || item.orderedQty || 0;
            const already = item.deliveredQty || 0;
            const maxForItem = Math.max(ordered - already, 0);
            const add = Math.min(remaining, maxForItem);
            if (add > 0) {
              qtyUpdates.push({
                rowIndex: item.__rowIndex,
                values: { 'Delivered Qty': already + add },
                expectedId: item.orderItemId,
              });
              remaining -= add;
            }
          }
          if (qtyUpdates.length > 0) {
            await updateRows(SHEET_NAMES.ORDER_ITEMS, qtyUpdates, { expectedIdColumn: 'Order Item ID' });
          }
        }
      } catch (err) {
        console.warn('[delivery] Could not update Delivered Qty:', err.message);
      }
    }

    if (orderId) {
      let life;
      try {
        // force: Complete Delivery always finalizes Order → Delivered
        // (handles out-of-sync lifecycle, e.g. still Processing).
        life = await setOrderLifecycle(orderId, LIFECYCLE.DELIVERED, user, { force: true });
      } catch (err) {
        life = { success: false, error: err.message };
      }

      if (!life || !life.success) {
        const reason = (life && life.error) || 'unknown error';
        logActivity({
          type: 'Delivery Completed',
          user,
          message: `Delivery ${deliveryId} set Completed, but Order ${orderId} lifecycle update FAILED: ${reason}`,
          meta: {
            entityType: 'Delivery',
            department: 'Delivery',
            entityId: deliveryId,
            orderId,
            oldStatus,
            newStatus: String(newStatus),
            error: reason,
          },
        });
        return {
          success: false,
          error: `Delivery status was updated to ${newStatus}, but Order lifecycle update failed: ${reason}`,
          deliveryId,
          deliveryStatus: String(newStatus),
          orderLifecycleFailed: true,
        };
      }

      // Skip duplicate history when already Completed + already Delivered.
      if (!(wasCompleted && life.changed === false)) {
        logActivity({
          type: 'Delivery Completed',
          user,
          message: `Delivery ${deliveryId} completed — Order ${orderId} → Delivered`,
          meta: {
            entityType: 'Delivery',
            department: 'Delivery',
            entityId: deliveryId,
            orderId,
            oldStatus,
            newStatus: String(newStatus),
            orderLifecycle: life.status,
          },
        });

        triggerEmailNotification({
          event: EMAIL_EVENTS.ORDER_DELIVERED,
          orderId,
          previousStage: 'Delivery',
          newStage: life.status || 'Delivered',
          recordData: {
            id: deliveryId,
            orderStatus: life.status || 'Delivered',
          },
          extraDetails: { user, recordId: deliveryId },
        });
      }

      return {
        success: true,
        deliveryId,
        deliveryStatus: String(newStatus),
        orderLifecycle: life.status,
        orderId,
        alreadyCompleted: wasCompleted,
      };
    }
  }

  logActivity({
    type: 'Delivery Updated',
    user,
    message: `Delivery ${deliveryId} updated`,
    meta: {
      entityType: 'Delivery',
      department: 'Delivery',
      entityId: deliveryId,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
    },
  });

  return { success: true, deliveryId, deliveryStatus: newStatus || oldStatus };
}

export async function getDeliveryDocuments(deliveryId) {
  const rows = await getRows(SHEET_NAMES.DOCUMENTS);
  const docs = rows.filter((r) =>
    String(r['Document ID'] || '').trim() !== '' &&
    parseText(r['Entity Type']) === 'Delivery' &&
    parseText(r['Entity ID']) === deliveryId
  );
  return docs.map(serializeDocument);
}
