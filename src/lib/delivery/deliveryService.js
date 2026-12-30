import { readSheet, getRows, appendRows, updateRow, updateRows, invalidateAllSheetsCache } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { setOrderLifecycle, getOrderItems } from '@/lib/orders/ordersService';
import { LIFECYCLE, normalizeLifecycle, isTerminal, filterByMasterOrLegacyStatus } from '@/lib/orders/orderLifecycle';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';
import { triggerEmailNotification, EMAIL_EVENTS } from '@/lib/email/emailService';
import { getFinancialSummaryEngine } from '@/lib/payments/financialSummaryService';
import { parseTransporter } from '@/lib/dispatch/transportMeta.mjs';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function serializeDelivery(row, lifecycleMap, customerMap, dispatchMap) {
  const orderId = parseText(row['Order ID'] || row['order id']);
  const dispatchId = parseText(row['Dispatch ID'] || row['dispatch id']);
  const dispatchInfo = dispatchId ? dispatchMap?.get(dispatchId) : null;

  const rawTransporter = parseTransporter(row['Transporter'] || row['transporter']);
  return {
    deliveryId: parseText(row['Delivery ID'] || row['delivery id']),
    orderId,
    dispatchId,
    customerId: parseText(row['Customer ID'] || row['customer id']),
    customerName: parseText(row['Customer Name'] || row['customer name']) || (orderId ? (customerMap?.get(orderId) || '') : '') || '',
    deliveryDate: normalizeExcelDate(row['Delivery Date'] || row['delivery date']) || parseText(row['Delivery Date'] || row['delivery date']) || '',
    transporter: rawTransporter.name || dispatchInfo?.transporter || '',
    transportPayBy: rawTransporter.payBy || dispatchInfo?.transportPayBy || '',
    transportAmount: rawTransporter.amount ?? dispatchInfo?.transportAmount ?? null,
    vehicleNumber: parseText(row['Vehicle Number'] || row['vehicle number'] || row['Vehicle No'] || row['vehicle no']) || dispatchInfo?.vehicleNumber || '',
    lrNumber: parseText(row['LR Number'] || row['lr number'] || row['LR No'] || row['lr no']) || dispatchInfo?.lrNumber || '',
    address: parseText(row['Address'] || row['address'] || row['Dispatch Address'] || row['dispatch address']) || dispatchInfo?.dispatchAddress || '',
    receivedBy: parseText(row['Received By'] || row['received by']),
    receiverContact: parseText(row['Receiver Contact'] || row['receiver contact']),
    podNumber: parseText(row['POD Number'] || row['pod number'] || row['POD No']),
    podFile: parseText(row['POD File'] || row['pod file']),
    deliveryStatus: parseText(row['Delivery Status'] || row['delivery status']) || 'Pending',
    deliveryRemark: parseText(row['Delivery Remark'] || row['delivery remark']),
    verifiedBy: parseText(row['Verified By'] || row['verified by']),
    verificationDate: normalizeExcelDate(row['Verification Date'] || row['verification date']) || parseText(row['Verification Date'] || row['verification date']) || '',
    orderLifecycle: orderId ? (lifecycleMap?.get(orderId) || undefined) : undefined,
    __rowIndex: row.__rowIndex,
  };
}

async function buildDispatchMap(dispatchIds, options = {}) {
  const dispatchMap = new Map();
  const ids = [...new Set((dispatchIds || []).filter(Boolean))];
  if (ids.length === 0) return dispatchMap;
  try {
    const rows = await getRows(SHEET_NAMES.DISPATCH, options);
    const wanted = new Set(ids);
    for (const rowObj of rows) {
      const did = parseText(rowObj['Dispatch ID'] || rowObj['dispatch id']);
      if (did && wanted.has(did)) {
        const t = parseTransporter(rowObj['Transporter'] || rowObj['transporter']);
        dispatchMap.set(did, {
          transporter: t.name,
          transportPayBy: t.payBy,
          transportAmount: t.amount,
          vehicleNumber: parseText(rowObj['Vehicle Number'] || rowObj['vehicle number'] || rowObj['Vehicle No'] || rowObj['vehicle no']),
          lrNumber: parseText(rowObj['LR Number'] || rowObj['lr number'] || rowObj['LR No'] || rowObj['lr no']),
          dispatchAddress: parseText(rowObj['Dispatch Address'] || rowObj['dispatch address'] || rowObj['Address'] || rowObj['address']),
        });
      }
    }
  } catch { /* omit */ }
  return dispatchMap;
}

async function buildLifecycleMap(orderIds, options = {}) {
  const lifecycleMap = new Map();
  const customerMap = new Map();
  const ids = [...new Set((orderIds || []).filter(Boolean))];
  if (ids.length === 0) return { lifecycleMap, customerMap };
  try {
    const rows = await getRows(SHEET_NAMES.ORDERS, options);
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

function serializeDispatch(row) {
  return {
    dispatchId: parseText(row['Dispatch ID'] || row['dispatch id']),
    orderId: parseText(row['Order ID'] || row['order id']),
    invoiceId: parseText(row['Invoice ID'] || row['invoice id']),
    customerId: parseText(row['Customer ID'] || row['customer id']),
    dispatchStatus: parseText(row['Dispatch Status'] || row['dispatch status']) || 'Pending',
    dispatchQty: parseNumber(row['Dispatch Qty'] || row['dispatch qty']),
  };
}

function serializeDocument(row) {
  return {
    documentId: parseText(row['Document ID'] || row['document id']),
    entityType: parseText(row['Entity Type'] || row['entity type']),
    entityId: parseText(row['Entity ID'] || row['entity id']),
    orderId: parseText(row['Order ID'] || row['order id']),
    documentType: parseText(row['Document Type'] || row['document type']),
    documentNumber: parseText(row['Document Number'] || row['document number']),
    documentDate: normalizeExcelDate(row['Document Date'] || row['document date']) || parseText(row['Document Date'] || row['document date']) || '',
    fileUrl: parseText(row['File URL'] || row['file url']),
    uploadedBy: parseText(row['Uploaded By'] || row['uploaded by']),
    uploadedDate: normalizeExcelDate(row['Uploaded Date'] || row['uploaded date']) || parseText(row['Uploaded Date'] || row['uploaded date']) || '',
    remark: parseText(row['Remark'] || row['remark']),
    status: parseText(row['Status'] || row['status']) || 'Active',
  };
}

async function ensureDeliveryRecordsForDeliveryStageOrders() {
  try {
    const [orderRows, dispatchRows, deliveryRows] = await Promise.all([
      getRows(SHEET_NAMES.ORDERS, { forceRefresh: true }),
      getRows(SHEET_NAMES.DISPATCH, { forceRefresh: true }),
      getRows(SHEET_NAMES.DELIVERY, { forceRefresh: true }),
    ]);

    const deliveryStageOrders = orderRows.filter((r) => {
      const st = normalizeLifecycle(parseText(r['Order Status'] || r['order status'])).toLowerCase();
      return st === 'delivery';
    });

    if (deliveryStageOrders.length === 0) return;

    const existingDeliveryOrderIds = new Set(
      deliveryRows.map((r) => parseText(r['Order ID'] || r['order id'])).filter(Boolean)
    );

    for (const orderRow of deliveryStageOrders) {
      const orderId = parseText(orderRow['Order ID'] || orderRow['order id']);
      if (!orderId || existingDeliveryOrderIds.has(orderId)) continue;

      const dispatchRow = dispatchRows.find((r) => parseText(r['Order ID'] || r['order id']) === orderId);
      if (!dispatchRow) continue;

      const dispatchId = parseText(dispatchRow['Dispatch ID'] || dispatchRow['dispatch id']);
      if (!dispatchId) continue;

      const today = todaySheetDate();
      const deliveryId = await generateId(SHEET_NAMES.DELIVERY);
      const deliveryRow = {
        'Delivery ID': deliveryId,
        'Order ID': orderId,
        'Dispatch ID': dispatchId,
        'Customer ID': parseText(dispatchRow['Customer ID'] || dispatchRow['customer id'] || orderRow['Customer ID'] || orderRow['customer id']) || '',
        'Delivery Date': today,
        'Received By': '',
        'Receiver Contact': '',
        'POD Number': '',
        'POD File': '',
        'Delivery Status': 'Pending',
        'Delivery Remark': '',
        'Verified By': '',
        'Verification Date': '',
      };

      await appendRows(SHEET_NAMES.DELIVERY, [deliveryRow]);
      invalidateAllSheetsCache();
    }
  } catch (err) {
    console.warn('[delivery] ensureDeliveryRecords error:', err.message);
  }
}

export async function getDeliveries({ status, orderId, dispatchId, forceRefresh = false } = {}) {

  let list = [];
  try {
    const rows = await getRows(SHEET_NAMES.DELIVERY, { forceRefresh });
    list = rows.filter((r) => parseText(r['Delivery ID'] || r['delivery id']).trim() !== '');
  } catch (err) {
    console.warn('[delivery] Could not read Delivery sheet:', err.message);
    return [];
  }

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID'] || r['order id']) === orderId);
  }

  if (dispatchId) {
    list = list.filter((r) => parseText(r['Dispatch ID'] || r['dispatch id']) === dispatchId);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['Delivery Date'] || a['delivery date'] || '');
    const dateB = parseText(b['Delivery Date'] || b['delivery date'] || '');
    return dateB.localeCompare(dateA);
  });

  const { lifecycleMap, customerMap } = await buildLifecycleMap(
    list.map((r) => parseText(r['Order ID'] || r['order id'])),
    { forceRefresh }
  );

  const dispatchMap = await buildDispatchMap(
    list.map((r) => parseText(r['Dispatch ID'] || r['dispatch id'])),
    { forceRefresh }
  );

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'active delivery' || wanted === 'delivery') {
      list = list.filter((row) => {
        const oid = parseText(row['Order ID'] || row['order id']);
        const did = parseText(row['Delivery ID'] || row['delivery id']);
        const ds = parseText(row['Delivery Status'] || row['delivery status']).trim().toLowerCase();
        const lc = String(lifecycleMap.get(oid) || '').trim().toLowerCase();
        if (lc === 'delivery') return true;
        // Fulfillment (FV-) deliveries awaiting verification remain active on partial orders.
        if (
          did.startsWith('FV-') &&
          !['verified', 'completed', 'cancelled', 'canceled', 'reversed'].includes(ds) &&
          !['delivered', 'closed', 'cancelled'].includes(lc)
        ) {
          return true;
        }
        return false;
      });
    } else if (wanted === 'completed' || wanted === 'delivered' || wanted === 'completed history') {
      list = list.filter((row) => {
        const oid = parseText(row['Order ID'] || row['order id']);
        const lc = String(lifecycleMap.get(oid) || '').trim().toLowerCase();
        return lc === 'delivered';
      });
    } else if (wanted === 'all' || wanted === 'all delivery' || wanted === 'history') {
      // Return all deliveries without filtering by stage
    } else {
      list = filterByMasterOrLegacyStatus(
        list,
        wanted,
        (row) => lifecycleMap.get(parseText(row['Order ID'] || row['order id'])) || '',
        (row) => parseText(row['Delivery Status'] || row['delivery status'])
      );
    }
  }

  return list.map((row) => serializeDelivery(row, lifecycleMap, customerMap, dispatchMap));
}

async function getPendingDeliveryDispatches({ search, customer, dateFrom, dateTo } = {}) {
  const inactiveStatus = (s) => /^(cancelled|canceled|reversed|rejected|invalid)$/i.test(String(s || '').trim());
  try {
    const [dispatchRows, dispatchItemRows, deliveryItemRows, orderRows, invoiceRows] = await Promise.all([
      getRows(SHEET_NAMES.DISPATCH).catch(() => []),
      getRows(SHEET_NAMES.DISPATCH_ITEMS).catch(() => []),
      getRows(SHEET_NAMES.DELIVERY_ITEMS).catch(() => []),
      getRows(SHEET_NAMES.ORDERS).catch(() => []),
      getRows(SHEET_NAMES.INVOICES).catch(() => []),
    ]);

    const orderNames = new Map();
    const orderLifecycle = new Map();
    for (const o of orderRows) {
      const oid = parseText(o['Order ID'] || o['order id']);
      if (!oid) continue;
      orderNames.set(oid, parseText(o['Customer Name'] || o['customer name']));
      orderLifecycle.set(oid, normalizeLifecycle(parseText(o['Order Status'] || o['order status'])));
    }

    const invoiceAddresses = new Map();
    for (const inv of invoiceRows) {
      const oid = parseText(inv['Order ID'] || inv['order id']);
      if (oid) invoiceAddresses.set(oid, parseText(inv['Shipping Address'] || inv['Billing Address'] || inv['Address']));
    }

    const receivedByDispatchItem = new Map();
    for (const item of deliveryItemRows) {
      if (inactiveStatus(item['Delivery Status'] || item['delivery status'])) continue;
      const diId = parseText(item['Dispatch Item ID']);
      if (!diId) continue;
      const qty = parseNumberOrZero(item['Delivered Qty']);
      receivedByDispatchItem.set(diId, (receivedByDispatchItem.get(diId) || 0) + qty);
    }

    const itemsByDispatch = new Map();
    for (const item of dispatchItemRows) {
      if (inactiveStatus(item['Status'] || item['status'])) continue;
      const did = parseText(item['Dispatch ID']);
      if (!did) continue;
      const diId = parseText(item['Dispatch Item ID']);
      const dispatchedQty = parseNumberOrZero(item['Dispatched Qty']);
      const alreadyReceivedQty = receivedByDispatchItem.get(diId) || 0;
      const remainingQty = Math.max(0, dispatchedQty - alreadyReceivedQty);
      if (remainingQty <= 0) continue;
      if (!itemsByDispatch.has(did)) itemsByDispatch.set(did, []);
      itemsByDispatch.get(did).push({
        dispatchItemId: diId,
        partNo: parseText(item['Part No']),
        description: parseText(item['Description']),
        uom: parseText(item['UOM']),
        dispatchedQty,
        alreadyReceivedQty,
        remainingQty,
      });
    }

    const list = [];
    for (const row of dispatchRows) {
      const dispatchId = parseText(row['Dispatch ID'] || row['dispatch id']);
      if (!dispatchId.startsWith('FD-')) continue;
      if (inactiveStatus(row['Dispatch Status'] || row['dispatch status'])) continue;

      const parsedTransport = parseTransporter(row['Transporter'] || row['transporter']);
      const transporter = parsedTransport.name;
      const lrNumber = parseText(row['LR Number'] || row['lr number'] || row['LR No']);
      const vehicleNumber = parseText(row['Vehicle Number'] || row['vehicle number'] || row['Vehicle No']);
      // Only show on /delivery once the Dispatch team has entered transport details.
      if (!transporter && !lrNumber && !vehicleNumber) continue;

      const pendingItems = itemsByDispatch.get(dispatchId) || [];
      if (!pendingItems.length) continue;

      const orderId = parseText(row['Order ID'] || row['order id']);
      const customerId = parseText(row['Customer ID'] || row['customer id']);
      const customerName = parseText(row['Customer Name'] || row['customer name']) || orderNames.get(orderId) || customerId;
      const dispatchDate = normalizeExcelDate(row['Dispatch Date'] || row['dispatch date']) || parseText(row['Dispatch Date'] || row['dispatch date']) || '';
      const dispatchAddress = parseText(row['Dispatch Address'] || row['dispatch address']) || invoiceAddresses.get(orderId) || '';
      const totalRemainingQty = pendingItems.reduce((sum, i) => sum + i.remainingQty, 0);
      const totalDispatchedQty = pendingItems.reduce((sum, i) => sum + i.dispatchedQty, 0);

      if (search) {
        const term = String(search).trim().toLowerCase();
        if (term && ![dispatchId, orderId, customerId, customerName, transporter, lrNumber, vehicleNumber].join(' ').toLowerCase().includes(term)) continue;
      }
      if (customer) {
        const term = String(customer).trim().toLowerCase();
        if (term && !customerName.toLowerCase().includes(term) && !customerId.toLowerCase().includes(term)) continue;
      }
      if (!isDateInRange(dispatchDate, dateFrom, dateTo)) continue;

      list.push({
        dispatchId,
        dispatchNumber: parseText(row['Dispatch Number']) || dispatchId,
        orderId,
        invoiceId: parseText(row['Invoice ID']),
        customerId,
        customerName,
        dispatchDate,
        transporter,
        transportPayBy: parsedTransport.payBy,
        transportAmount: parsedTransport.amount,
        lrNumber,
        vehicleNumber,
        address: dispatchAddress,
        orderLifecycle: orderLifecycle.get(orderId) || 'Delivery',
        totalDispatchedQty,
        totalRemainingQty,
        items: pendingItems,
      });
    }

    list.sort((a, b) => String(b.dispatchDate || '').localeCompare(String(a.dispatchDate || '')));
    return list;
  } catch (err) {
    console.warn('[delivery] Could not compute pending delivery dispatches:', err.message);
    return [];
  }
}

export async function getDeliveriesPage({ status, search, customer, deliveryStatus, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);
  const [allDeliveries, pendingDispatches] = await Promise.all([
    getDeliveries({ status }),
    getPendingDeliveryDispatches({ search, customer, dateFrom, dateTo }),
  ]);

  const filtered = allDeliveries.filter((dlv) => {
    try {
      if (search) {
        const term = String(search).trim().toLowerCase();
        if (term) {
          const searchable = [
            dlv.deliveryId,
            dlv.orderId,
            dlv.dispatchId,
            dlv.customerId,
            dlv.customerName,
            dlv.transporter,
            dlv.vehicleNumber,
            dlv.lrNumber,
            dlv.address,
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
    console.warn('[delivery] Could not load financial summary engine:', err.message);
  }

  const rawSliced = filtered.slice(start, start + safeLimit);
  const data = rawSliced.map((d) => {
    let finSummary = { status: 'UNPAID', outstandingAmount: 0, label: 'Unpaid' };
    if (engine) {
      try {
        finSummary = engine.getOrderFinancialSummary(d.orderId);
      } catch (_) {}
    }
    return {
      ...d,
      financialSummary: finSummary,
    };
  });

  const customers = [...new Set(allDeliveries.map((d) => d.customerName).filter(Boolean))];
  const statuses = [...new Set(allDeliveries.map((d) => d.deliveryStatus).filter(Boolean))];

  const enrichedPendingDispatches = pendingDispatches.map((pd) => {
    let finSummary = { status: 'UNPAID', outstandingAmount: 0, label: 'Unpaid' };
    if (engine) {
      try {
        finSummary = pd.invoiceId
          ? engine.getInvoiceFinancialSummary(pd.invoiceId)
          : engine.getOrderFinancialSummary(pd.orderId);
      } catch (_) {}
    }
    return { ...pd, financialSummary: finSummary };
  });

  return {
    data,
    pendingDispatches: enrichedPendingDispatches,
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
  let rows = [];
  try {
    rows = await getRows(SHEET_NAMES.DELIVERY);
  } catch {
    return null;
  }
  let row = rows.find((r) => {
    const id = parseText(r['Delivery ID'] || r['delivery id']).toLowerCase();
    const num = parseText(r['Delivery Number'] || r['delivery number']).toLowerCase();
    return id === target || num === target;
  });

  // Fallback: If not found in memory cache, force-refresh sheet cache to ensure newly created deliveries are found!
  if (!row) {
    try {
      rows = await getRows(SHEET_NAMES.DELIVERY, { forceRefresh: true });
      row = rows.find((r) => {
        const id = parseText(r['Delivery ID'] || r['delivery id']).toLowerCase();
        const num = parseText(r['Delivery Number'] || r['delivery number']).toLowerCase();
        return id === target || num === target;
      });
    } catch { /* ignore */ }
  }

  if (!row) return null;
  const orderId = parseText(row['Order ID'] || row['order id']);
  const { lifecycleMap, customerMap } = await buildLifecycleMap([orderId]);
  const delivery = serializeDelivery(row, lifecycleMap, customerMap);
  let items = [];
  if (orderId) {
    try {
      items = /^FV-/.test(deliveryId)
        ? (await getRows(SHEET_NAMES.DELIVERY_ITEMS)).filter(item => item['Delivery ID'] === deliveryId).map(item => ({ orderItemId: item['Order Item ID'], partNo: item['Part No'], dispatchedQty: Number(item['Delivered Qty']), deliveredQty: item['Delivery Status'] === 'Verified' ? Number(item['Delivered Qty']) : 0, uom: item.UOM }))
        : await getOrderItems(orderId);
    } catch { /* omit */ }
  }
  return { ...delivery, items };
}

export async function checkDeliveryEligibility(dispatchId) {
  const errors = [];

  if (!dispatchId) {
    return { eligible: false, errors: ['Dispatch ID is required'] };
  }

  let dispatchRow = null;
  try {
    const dispatchRows = await getRows(SHEET_NAMES.DISPATCH, { forceRefresh: true });
    dispatchRow = dispatchRows.find((r) => parseText(r['Dispatch ID'] || r['dispatch id']).trim().toLowerCase() === String(dispatchId).trim().toLowerCase());
  } catch { /* omit */ }

  if (!dispatchRow) {
    return { eligible: false, errors: ['Dispatch not found'] };
  }

  const dispatch = serializeDispatch(dispatchRow);

  if (dispatch.dispatchStatus.toLowerCase() === 'cancelled') {
    errors.push('Cannot create delivery for a cancelled Dispatch');
  }

  const orderId = parseText(dispatchRow['Order ID'] || dispatchRow['order id']);
  let orderStatus = '';
  if (orderId) {
    try {
      const orderRows = await getRows(SHEET_NAMES.ORDERS, { forceRefresh: true });
      const orderRow = orderRows.find((r) => parseText(r['Order ID'] || r['order id']) === orderId);
      if (orderRow) {
        orderStatus = normalizeLifecycle(parseText(orderRow['Order Status'] || orderRow['order status']));
      }
    } catch { /* order check best-effort */ }
  }

  if (dispatch.dispatchStatus.toLowerCase() !== 'completed' && orderStatus !== LIFECYCLE.DELIVERY && orderStatus !== LIFECYCLE.DELIVERED) {
    errors.push('Dispatch must be Completed before Delivery can be created');
  }

  if (orderStatus && isTerminal(orderStatus) && orderStatus !== LIFECYCLE.DELIVERED) {
    errors.push(`Order is ${orderStatus}`);
  }

  try {
    const deliveryRows = await getRows(SHEET_NAMES.DELIVERY, { forceRefresh: true });
    const existingDeliveries = deliveryRows.filter((r) => parseText(r['Dispatch ID'] || r['dispatch id']).trim().toLowerCase() === String(dispatchId).trim().toLowerCase());

    if (existingDeliveries.length > 0) {
      const pendingDelivery = existingDeliveries.find((d) =>
        parseText(d['Delivery Status'] || d['delivery status']).toLowerCase() !== 'completed' &&
        parseText(d['Delivery Status'] || d['delivery status']).toLowerCase() !== 'cancelled'
      );
      if (pendingDelivery) {
        errors.push(`Dispatch already has a pending Delivery: ${parseText(pendingDelivery['Delivery ID'] || pendingDelivery['delivery id'])}`);
      }
    }
  } catch { /* omit */ }

  return {
    eligible: errors.length === 0,
    errors,
    dispatch,
  };
}

export async function createDelivery(deliveryData, user = 'System') {
  if (/^FD-/.test(deliveryData.dispatchId || '')) throw new Error('Use the order fulfillment controls for this dispatch.');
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
  invalidateAllSheetsCache();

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
  if (/^(FI|FL|FP|FD|FV)-/.test(String(deliveryId))) throw new Error('Use the order fulfillment controls for this record.');
  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.DELIVERY, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Delivery ID'] || rowObj['delivery id']) === deliveryId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Delivery Status'] || rowObj['delivery status']) || '';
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
  invalidateAllSheetsCache();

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

  // Completing delivery: Delivery Status = Completed AND Order → Delivered or Partially Delivered.
  if (completing && !wasCancelled) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[rowIndex][colIndex];
    });
    const orderId = parseText(rowObj['Order ID'] || rowObj['order id']);
    const dispatchId = parseText(rowObj['Dispatch ID'] || rowObj['dispatch id']);

    if (!wasCompleted && orderId && dispatchId) {
      try {
        const { getOrderDispatchSummary } = await import('@/lib/dispatch/dispatchService');
        const items = await getOrderItems(orderId);

        let deliveryItems = updates.items || [];
        if (!Array.isArray(deliveryItems) || deliveryItems.length === 0) {
          const dispatchRows = await getRows(SHEET_NAMES.DISPATCH);
          const dRow = dispatchRows.find((r) => parseText(r['Dispatch ID'] || r['dispatch id']) === dispatchId);
          const deliveryQty = dRow ? parseNumberOrZero(dRow['Dispatch Qty'] || dRow['dispatch qty']) : 0;
          if (deliveryQty > 0) {
            let remaining = deliveryQty;
            for (const item of items) {
              if (remaining <= 0) break;
              const ordered = item.requiredQty || item.orderedQty || 0;
              const already = item.deliveredQty || 0;
              const maxForItem = Math.max(ordered - already, 0);
              const add = Math.min(remaining, maxForItem);
              if (add > 0) {
                deliveryItems.push({
                  orderItemId: item.orderItemId,
                  partNo: item.partNo,
                  deliveredQty: add,
                });
                remaining -= add;
              }
            }
          }
        }

        const qtyUpdates = [];
        for (const delItem of deliveryItems) {
          const itemQty = parseNumberOrZero(delItem.deliveredQty);
          if (itemQty <= 0) continue;

          const existingItem = items.find(
            (i) => i.orderItemId === delItem.orderItemId || i.partNo === delItem.partNo
          );
          if (existingItem) {
            qtyUpdates.push({
              rowIndex: existingItem.__rowIndex,
              values: { 'Delivered Qty': (existingItem.deliveredQty || 0) + itemQty },
              expectedId: existingItem.orderItemId,
            });
          }
        }

        if (qtyUpdates.length > 0) {
          await updateRows(SHEET_NAMES.ORDER_ITEMS, qtyUpdates, { expectedIdColumn: 'Order Item ID' });
        }

        const summary = await getOrderDispatchSummary(orderId);
        let targetStatus = LIFECYCLE.PARTIALLY_DELIVERED;

        if (summary.totalDelivered >= summary.totalOrdered && summary.totalOrdered > 0) {
          targetStatus = LIFECYCLE.DELIVERED;
        } else if (summary.totalDelivered > 0) {
          targetStatus = LIFECYCLE.PARTIALLY_DELIVERED;
        } else if (summary.totalDispatched >= summary.totalOrdered) {
          targetStatus = LIFECYCLE.DELIVERY;
        } else {
          targetStatus = LIFECYCLE.DISPATCH;
        }

        await setOrderLifecycle(orderId, targetStatus, user, { force: true });
        invalidateAllSheetsCache();

        logActivity({
          type: 'Delivery Completed',
          user,
          message: `Delivery ${deliveryId} completed — Order ${orderId} → ${targetStatus}`,
          meta: {
            entityType: 'Delivery',
            department: 'Delivery',
            entityId: deliveryId,
            orderId,
            oldStatus,
            newStatus: String(newStatus),
            orderLifecycle: targetStatus,
          },
        });

        triggerEmailNotification({
          event: EMAIL_EVENTS.ORDER_DELIVERED,
          orderId,
          previousStage: 'Delivery',
          newStage: targetStatus,
          recordData: {
            id: deliveryId,
            orderStatus: targetStatus,
          },
          extraDetails: { user, recordId: deliveryId },
        });

        return {
          success: true,
          deliveryId,
          deliveryStatus: String(newStatus),
          orderLifecycle: targetStatus,
          orderId,
          alreadyCompleted: wasCompleted,
        };
      } catch (err) {
        console.warn('[delivery] Could not update Delivered Qty & lifecycle:', err.message);
      }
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
  try {
    const rows = await getRows(SHEET_NAMES.DOCUMENTS);
    const docs = rows.filter((r) =>
      String(r['Document ID'] || r['document id'] || '').trim() !== '' &&
      parseText(r['Entity Type'] || r['entity type']) === 'Delivery' &&
      parseText(r['Entity ID'] || r['entity id']) === deliveryId
    );
    return docs.map(serializeDocument);
  } catch {
    return [];
  }
}
