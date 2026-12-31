import { readSheet, getRows, appendRows, updateRow, updateRows, ensureColumns, invalidateAllSheetsCache } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { setOrderLifecycle, getOrders, getOrderItems } from '@/lib/orders/ordersService';
import { LIFECYCLE, normalizeLifecycle, isTerminal, assertTransition, stageForStatus, filterByMasterOrLegacyStatus } from '@/lib/orders/orderLifecycle';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';
import { createDelivery, getDeliveries } from '@/lib/delivery/deliveryService';
import { triggerEmailNotification, EMAIL_EVENTS } from '@/lib/email/emailService';
import { getFinancialSummaryEngine } from '@/lib/payments/financialSummaryService';
import { loadInventory, invalidateCache as invalidateInventoryCache } from '@/lib/inventory/inventoryService';
import { INVENTORY_SHEET_NAME } from '@/lib/googleSheets/sheetConfig';
import { parseTransporter, serializeTransporter } from '@/lib/dispatch/transportMeta.mjs';

async function tallyHoldsFor(items) {
  const { readTransaction } = await import('@/lib/fulfillment/service');
  const { db } = await readTransaction([INVENTORY_SHEET_NAME]);
  const totals = new Map();
  for (const item of items) {
    const part = String(item.partNo || '').trim().toLowerCase();
    totals.set(part, (totals.get(part) || 0) + Number(item.dispatchQty || 0));
  }
  return [...totals].map(([part, qty]) => {
    const rows = db[INVENTORY_SHEET_NAME].filter(row => String(row['Parts No'] || row['Part No.'] || row['Part No'] || '').trim().toLowerCase() === part);
    const before = Number(rows[0]?.['A RAIPUR']);
    if (rows.length !== 1 || !Number.isFinite(before) || before < qty) throw new Error('Fresh Tally stock is insufficient for ' + part);
    return { part, location: 'A RAIPUR', expected: before - qty };
  });
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function serializeDispatch(row, lifecycleMap, customerMap, customerDetailsMap) {
  const orderId = parseText(row['Order ID'] || row['order id']);
  const customerId = parseText(row['Customer ID'] || row['customer id']);

  const custByCid = customerId ? customerDetailsMap?.get(`cust:${customerId}`) : null;
  const custByOid = orderId ? customerDetailsMap?.get(`order:${orderId}`) : null;

  const phone = parseText(row['Customer Mobile'] || row['Contact Number'] || row['Contact No'] || row['Mobile No']) || custByCid?.phone || '';
  const address = parseText(row['Dispatch Address'] || row['dispatch address'] || row['Address'] || row['address']) || custByOid?.address || custByCid?.address || '';

  const transport = parseTransporter(row['Transporter'] || row['transporter']);

  return {
    dispatchId: parseText(row['Dispatch ID'] || row['dispatch id']),
    orderId,
    invoiceId: parseText(row['Invoice ID'] || row['invoice id']),
    dispatchNumber: parseText(row['Dispatch Number'] || row['dispatch number'] || row['Dispatch No']),
    dispatchDate: normalizeExcelDate(row['Dispatch Date'] || row['dispatch date']) || parseText(row['Dispatch Date'] || row['dispatch date']) || '',
    customerId,
    customerName: parseText(row['Customer Name'] || row['customer name']) || (orderId ? (customerMap?.get(orderId) || '') : '') || '',
    customerPhone: phone,
    transporter: transport.name,
    transportPayBy: transport.payBy,
    transportAmount: transport.amount,
    vehicleNumber: parseText(row['Vehicle Number'] || row['vehicle number'] || row['Vehicle No'] || row['vehicle no']),
    lrNumber: parseText(row['LR Number'] || row['lr number'] || row['LR No'] || row['lr no']),
    dispatchQty: parseNumberOrZero(row['Dispatch Qty'] || row['dispatch qty']),
    dispatchStatus: parseText(row['Dispatch Status'] || row['dispatch status']) || 'Pending',
    dispatchAddress: address,
    preparedBy: parseText(row['Prepared By'] || row['prepared by']),
    approvedBy: parseText(row['Approved By'] || row['approved by']),
    remark: parseText(row['Remark'] || row['remark']),
    itemsDetail: parseText(row['Items Detail'] || row['items detail']),
    orderLifecycle: orderId ? (lifecycleMap?.get(orderId) || undefined) : undefined,
    __rowIndex: row.__rowIndex,
  };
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

async function buildCustomerDetailsMap(customerIds, orderIds, options = {}) {
  const customerDetailsMap = new Map();
  try {
    const [custRows, invRows] = await Promise.all([
      getRows(SHEET_NAMES.CUSTOMERS, options).catch(() => []),
      getRows(SHEET_NAMES.INVOICES, options).catch(() => []),
    ]);

    for (const r of custRows) {
      const cid = parseText(r['Customer ID'] || r['customer id']);
      if (cid) {
        customerDetailsMap.set(`cust:${cid}`, {
          phone: parseText(r['Contact Number'] || r['Contact Person'] || r['Contact No'] || r['Mobile No']),
          address: parseText(r['Full Address with GST'] || r['Full Address'] || r['Address']),
        });
      }
    }

    for (const r of invRows) {
      const oid = parseText(r['Order ID'] || r['order id']);
      if (oid) {
        customerDetailsMap.set(`order:${oid}`, {
          address: parseText(r['Shipping Address'] || r['Billing Address'] || r['Address']),
        });
      }
    }
  } catch { /* omit */ }
  return customerDetailsMap;
}

/**
 * Calculates product-wise dispatch, delivery, and pending quantities for an order.
 */
export async function getOrderDispatchSummary(orderId) {
  if (!orderId) {
    return {
      orderId: '',
      totalOrdered: 0,
      totalDispatched: 0,
      totalDelivered: 0,
      totalPendingDispatch: 0,
      totalPendingDelivery: 0,
      totalInTransit: 0,
      items: [],
    };
  }

  const items = await getOrderItems(orderId);
  let totalOrdered = 0;
  let totalDispatched = 0;
  let totalDelivered = 0;

  const itemSummaries = items.map((item) => {
    const ordered = item.requiredQty || item.orderedQty || 0;
    const dispatched = item.dispatchedQty || 0;
    const delivered = item.deliveredQty || 0;
    const pendingDispatch = Math.max(ordered - dispatched, 0);
    const pendingDelivery = Math.max(ordered - delivered, 0);
    const inTransit = Math.max(dispatched - delivered, 0);

    totalOrdered += ordered;
    totalDispatched += dispatched;
    totalDelivered += delivered;

    return {
      orderItemId: item.orderItemId,
      partNo: item.partNo,
      description: item.description || '',
      orderedQty: ordered,
      dispatchedQty: dispatched,
      deliveredQty: delivered,
      inTransitQty: inTransit,
      pendingDispatchQty: pendingDispatch,
      pendingDeliveryQty: pendingDelivery,
      availableQty: item.availableQty || 0,
      unitPrice: item.unitPrice || 0,
    };
  });

  const totalPendingDispatch = Math.max(totalOrdered - totalDispatched, 0);
  const totalPendingDelivery = Math.max(totalOrdered - totalDelivered, 0);
  const totalInTransit = Math.max(totalDispatched - totalDelivered, 0);

  return {
    orderId,
    totalOrdered,
    totalDispatched,
    totalDelivered,
    totalPendingDispatch,
    totalPendingDelivery,
    totalInTransit,
    items: itemSummaries,
  };
}

/**
 * Deducts physical stock from Inventory sheet for a dispatched product.
 */

export async function getDispatches({ status, orderId, invoiceId, forceRefresh = false } = {}) {
  let list = [];
  try {
    const rows = await getRows(SHEET_NAMES.DISPATCH, { forceRefresh });
    list = rows.filter((r) => parseText(r['Dispatch ID'] || r['dispatch id']).trim() !== '');
  } catch (err) {
    console.warn('[dispatch] Could not read Dispatch sheet:', err.message);
    if (err?.code === 'SHEET_NOT_FOUND' || err?.code === 'EMPTY_SHEET') {
      return [];
    }
    throw err;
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

  const { lifecycleMap, customerMap } = await buildLifecycleMap(
    list.map((r) => parseText(r['Order ID'] || r['order id'])),
    { forceRefresh }
  );

  const customerDetailsMap = await buildCustomerDetailsMap(
    list.map((r) => parseText(r['Customer ID'] || r['customer id'])),
    list.map((r) => parseText(r['Order ID'] || r['order id'])),
    { forceRefresh }
  );

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'active dispatch' || wanted === 'dispatch') {
      list = list.filter((row) => {
        const oid = parseText(row['Order ID'] || row['order id']);
        const did = parseText(row['Dispatch ID'] || row['dispatch id']);
        const ds = parseText(row['Dispatch Status'] || row['dispatch status']).trim().toLowerCase();
        const lc = String(lifecycleMap.get(oid) || '').trim().toLowerCase();
        if (lc === 'dispatch') return true;
        // Fulfillment (FD-) dispatches immediately move parent Order Status to Delivery
        // or Partially Delivered; keep them visible while non-terminal and not reversed.
        if (
          did.startsWith('FD-') &&
          !['cancelled', 'canceled', 'reversed'].includes(ds) &&
          !['delivered', 'closed', 'cancelled'].includes(lc)
        ) {
          return true;
        }
        return false;
      });
    } else if (wanted === 'all' || wanted === 'all dispatch' || wanted === 'history') {
      // Return all dispatches
    } else {
      list = filterByMasterOrLegacyStatus(
        list,
        wanted,
        (row) => lifecycleMap.get(parseText(row['Order ID'] || row['order id'])) || '',
        (row) => parseText(row['Dispatch Status'] || row['dispatch status'])
      );
    }
  }

  return list.map((row) => serializeDispatch(row, lifecycleMap, customerMap, customerDetailsMap));
}

async function getReadyForDispatchInvoices({ search, customer, dateFrom, dateTo } = {}) {
  const inactiveStatus = (s) => /^(cancelled|canceled|reversed|rejected|invalid)$/i.test(String(s || '').trim());
  try {
    const [invRows, invItemRows, dispItemRows, orderRows] = await Promise.all([
      getRows(SHEET_NAMES.INVOICES).catch(() => []),
      getRows(SHEET_NAMES.INVOICE_ITEMS).catch(() => []),
      getRows(SHEET_NAMES.DISPATCH_ITEMS).catch(() => []),
      getRows(SHEET_NAMES.ORDERS).catch(() => []),
    ]);

    const orderNames = new Map();
    for (const o of orderRows) {
      const oid = parseText(o['Order ID'] || o['order id']);
      if (oid) orderNames.set(oid, parseText(o['Customer Name'] || o['customer name']));
    }

    const invoicedByInvoice = new Map();
    for (const item of invItemRows) {
      const invId = parseText(item['Invoice ID'] || item['invoice id']);
      if (!invId) continue;
      const qty = parseNumberOrZero(item['Quantity'] || item['quantity']);
      invoicedByInvoice.set(invId, (invoicedByInvoice.get(invId) || 0) + qty);
    }

    const dispatchedByInvoice = new Map();
    for (const item of dispItemRows) {
      const invId = parseText(item['Invoice ID'] || item['invoice id']);
      if (!invId || inactiveStatus(item['Status'] || item['status'])) continue;
      const qty = parseNumberOrZero(item['Dispatched Qty'] || item['dispatched qty']);
      dispatchedByInvoice.set(invId, (dispatchedByInvoice.get(invId) || 0) + qty);
    }

    const list = [];
    for (const inv of invRows) {
      const invoiceId = parseText(inv['Invoice ID'] || inv['invoice id']);
      if (!invoiceId.startsWith('FI-')) continue;
      if (inactiveStatus(inv['Invoice Status'] || inv['invoice status'])) continue;
      if (parseText(inv['Accounts Approval Status']) !== 'Approved') continue;

      const invoicedQty = invoicedByInvoice.get(invoiceId) || 0;
      const dispatchedQty = dispatchedByInvoice.get(invoiceId) || 0;
      const remainingQty = Math.max(0, invoicedQty - dispatchedQty);
      if (remainingQty <= 0) continue;

      const orderId = parseText(inv['Order ID'] || inv['order id']);
      const customerId = parseText(inv['Customer ID'] || inv['customer id']);
      const customerName = parseText(inv['Customer Name'] || inv['customer name']) || orderNames.get(orderId) || customerId;
      const invoiceDate = normalizeExcelDate(inv['Invoice Date'] || inv['invoice date']) || parseText(inv['Invoice Date'] || inv['invoice date']) || '';
      const invoiceNumber = parseText(inv['Invoice Number'] || inv['invoice number']) || invoiceId;

      if (search) {
        const term = String(search).trim().toLowerCase();
        if (term && ![invoiceId, invoiceNumber, orderId, customerId, customerName].join(' ').toLowerCase().includes(term)) continue;
      }
      if (customer) {
        const term = String(customer).trim().toLowerCase();
        if (term && !customerName.toLowerCase().includes(term) && !customerId.toLowerCase().includes(term)) continue;
      }
      if (!isDateInRange(invoiceDate, dateFrom, dateTo)) continue;

      list.push({
        invoiceId,
        invoiceNumber,
        orderId,
        customerId,
        customerName,
        invoiceDate,
        totalInvoiceAmount: parseNumberOrZero(inv['Total Invoice Amount'] || inv['total invoice amount']),
        invoicedQty,
        dispatchedQty,
        remainingQty,
      });
    }

    list.sort((a, b) => String(b.invoiceDate || '').localeCompare(String(a.invoiceDate || '')));
    return list;
  } catch (err) {
    console.warn('[dispatch] Could not compute ready-for-dispatch invoices:', err.message);
    return [];
  }
}

export async function getDispatchesPage({ status, search, customer, transporter, dispatchStatus, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);
  const [dispatchResult, readyForDispatch] = await Promise.all([
    getDispatches({ status })
      .then((rows) => ({ rows, warning: '' }))
      .catch((err) => ({ rows: [], warning: err?.message || 'Could not read Dispatch sheet' })),
    getReadyForDispatchInvoices({ search, customer, dateFrom, dateTo }),
  ]);
  const allDispatches = dispatchResult.rows;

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
            d.customerPhone,
            d.transporter,
            d.vehicleNumber,
            d.lrNumber,
            d.dispatchAddress,
            d.preparedBy,
            d.approvedBy,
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
    readyForDispatch,
    warning: dispatchResult.warning || undefined,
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
  const customerDetailsMap = await buildCustomerDetailsMap([parseText(row['Customer ID'] || row['customer id'])], [orderId]);
  const dispatch = serializeDispatch(row, lifecycleMap, customerMap, customerDetailsMap);
  let items = [];
  if (orderId) {
    try {
      items = /^FD-/.test(dispatchId)
        ? (await getRows(SHEET_NAMES.DISPATCH_ITEMS)).filter(item => item['Dispatch ID'] === dispatchId).map(item => ({ dispatchItemId: item['Dispatch Item ID'], orderItemId: item['Order Item ID'], partNo: item['Part No'], dispatchedQty: Number(item['Dispatched Qty']), uom: item.UOM }))
        : await getOrderItems(orderId);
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
    const rows = await getRows(SHEET_NAMES.ORDERS, { forceRefresh: true });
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
  }

  if (!['Dispatch','Delivery','Partially Delivered'].includes(order.orderStatus)) errors.push('Order must be sent to Dispatch first');
  if(orderRow['Accounts Record'] && order.orderStatus==='Dispatch'){
    const existing=await getRows(SHEET_NAMES.DISPATCH,{forceRefresh:true});
    if(existing.some(d=>d['Order ID']===orderId && d['Dispatch Status']==='Pending')) errors.push('Complete the existing pending dispatch');
  }
  const summary = await getOrderDispatchSummary(orderId);
  if (summary.totalPendingDispatch <= 0 && summary.totalOrdered > 0) {
    errors.push(`All items in Order ${order.orderNumber || orderId} have already been fully dispatched.`);
  }

  if (invoiceId) {
    try {
      const invoiceRows = await getRows(SHEET_NAMES.INVOICES, { forceRefresh: true });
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

  return {
    eligible: errors.length === 0,
    errors,
    order,
    summary,
  };
}

export async function createDispatch(dispatchData, user = 'System') {
  if (/^FI-/.test(dispatchData.invoiceId || '')) throw new Error('Use the order fulfillment controls for this invoice.');
  const today = todaySheetDate();

  const orderId = dispatchData.orderId;
  const invoiceId = dispatchData.invoiceId || '';
  const requestedStatus = parseText(dispatchData.dispatchStatus) || 'Completed';
  const isPending = requestedStatus.toLowerCase() === 'pending';

  const eligibility = await checkDispatchEligibility(orderId, invoiceId);
  if (!eligibility.eligible) {
    return { success: false, errors: eligibility.errors };
  }

  const order = eligibility.order;
  const summary = eligibility.summary || (await getOrderDispatchSummary(orderId));

  // Determine dispatch items
  let dispatchItems = dispatchData.items || [];
  if (!Array.isArray(dispatchItems) || dispatchItems.length === 0) {
    dispatchItems = summary.items
      .filter((i) => i.pendingDispatchQty > 0)
      .map((i) => ({
        orderItemId: i.orderItemId,
        partNo: i.partNo,
        dispatchQty: i.pendingDispatchQty,
      }));
  }

  if (dispatchItems.length === 0) {
    return { success: false, errors: ['No products selected or available for dispatch'] };
  }

  let totalDispatchQty = 0;
  const itemUpdates = [];
  const itemsDetailJSON = [];

  for (const itemInput of dispatchItems) {
    const itemQty = parseNumberOrZero(itemInput.dispatchQty);
    if (itemQty <= 0) continue;

    const matchedItem = summary.items.find(
      (i) => i.orderItemId === itemInput.orderItemId || i.partNo === itemInput.partNo
    );

    if (!matchedItem) {
      return { success: false, errors: [`Product "${itemInput.partNo || itemInput.orderItemId}" is not part of Order ${orderId}`] };
    }

    if (itemQty > matchedItem.pendingDispatchQty) {
      return {
        success: false,
        errors: [`Dispatch Qty (${itemQty}) for "${matchedItem.partNo}" exceeds remaining pending quantity (${matchedItem.pendingDispatchQty})`],
      };
    }

    totalDispatchQty += itemQty;
    itemsDetailJSON.push({
      orderItemId: matchedItem.orderItemId,
      partNo: matchedItem.partNo,
      description: matchedItem.description,
      dispatchQty: itemQty,
    });

    if (!isPending) {
      const existingItems = await getOrderItems(orderId);
      const existingItem = existingItems.find((i) => i.orderItemId === matchedItem.orderItemId);
      if (existingItem) {
        itemUpdates.push({
          rowIndex: existingItem.__rowIndex,
          values: { 'Dispatched Qty': (existingItem.dispatchedQty || 0) + itemQty },
          expectedId: existingItem.orderItemId,
        });
      }

      // Deduct stock from physical inventory only when actually dispatched/completed
    }
  }

  if (totalDispatchQty <= 0) {
    return { success: false, errors: ['Total dispatch quantity must be greater than zero'] };
  }
  const tallyHolds = isPending ? [] : await tallyHoldsFor(itemsDetailJSON);

  // Update Order_Items sheet only for completed dispatches
  if (!isPending && itemUpdates.length > 0) {
    await updateRows(SHEET_NAMES.ORDER_ITEMS, itemUpdates, { expectedIdColumn: 'Order Item ID' });
  }

  const dispatchId = await generateId(SHEET_NAMES.DISPATCH);
  const dispatchNumber = dispatchData.dispatchNumber || `DSP-${orderId.slice(-4)}-${today.replace(/-/g, '')}`;

  await ensureColumns(SHEET_NAMES.DISPATCH, ['Items Detail']);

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
    'Dispatch Qty': totalDispatchQty,
    'Dispatch Status': isPending ? 'Pending' : 'Completed',
    'Dispatch Address': dispatchData.dispatchAddress || '',
    'Prepared By': dispatchData.preparedBy || user,
    'Approved By': isPending ? '' : user,
    'Remark': isPending ? (dispatchData.remark || '') : JSON.stringify({ note: dispatchData.remark || '', tallyHolds }),
    'Items Detail': JSON.stringify(itemsDetailJSON),
  };

  await appendRows(SHEET_NAMES.DISPATCH, [dispatchRow]);
  invalidateAllSheetsCache();

  // Create linked Delivery record only once dispatch is completed
  if (!isPending) {
    try {
      await createDelivery({ dispatchId }, user);
    } catch (delErr) {
      console.warn('[dispatch] Linked Delivery creation error:', delErr.message);
    }
  }

  // Update Order Lifecycle status
  let isFullyDispatched = false;
  let nextStage = LIFECYCLE.DISPATCH;
  if (!isPending) {
    const updatedSummary = await getOrderDispatchSummary(orderId);
    isFullyDispatched = updatedSummary.totalPendingDispatch === 0;
    if (isFullyDispatched) {
      nextStage = LIFECYCLE.DELIVERY;
    }
  }

  try {
    const orderRows = await getRows(SHEET_NAMES.ORDERS);
    const orderRow = orderRows.find((r) => parseText(r['Order ID'] || r['order id']) === orderId);
    const currentStatus = orderRow ? normalizeLifecycle(parseText(orderRow['Order Status'] || orderRow['order status'])) : '';

    if (currentStatus !== LIFECYCLE.DELIVERED && currentStatus !== LIFECYCLE.PARTIALLY_DELIVERED && currentStatus !== LIFECYCLE.CLOSED) {
      await setOrderLifecycle(orderId, nextStage, user, { force: true });
    }
  } catch (err) {
    console.warn('[dispatch] Could not set order lifecycle:', err.message);
  }

  invalidateAllSheetsCache();

  logActivity({
    type: 'Dispatch Created',
    user,
    message: `Dispatch ${dispatchNumber} created for Order ${orderId}, Qty: ${totalDispatchQty}`,
    meta: { entityType: 'Dispatch', department: 'Dispatch', entityId: dispatchId, orderId, isFullyDispatched },
  });

  triggerEmailNotification({
    event: EMAIL_EVENTS.DISPATCH_CREATED,
    orderId,
    previousStage: 'Payment',
    newStage: nextStage,
    recordData: {
      id: dispatchId,
      dispatchNumber,
      customerName: order.customerName,
      orderStatus: nextStage,
    },
    extraDetails: { user, recordId: dispatchId },
  });

  return {
    success: true,
    dispatchId,
    dispatchNumber,
    orderId,
    invoiceId,
    dispatchQty: totalDispatchQty,
    orderNumber: order.orderNumber,
    customerName: order.customerName,
    isFullyDispatched,
  };
}

export async function saveFulfillmentDispatchDetails(dispatchId, details = {}, user = 'Admin') {
  const id = String(dispatchId || '').trim();
  if (!/^FD-/.test(id)) {
    return { success: false, error: 'Only fulfillment (FD-) dispatches support this endpoint.' };
  }
  const rawTransporter = details.Transporter ?? details.transporter ?? '';
  const parsedExisting = parseTransporter(rawTransporter);
  const transporterName = parsedExisting.name;
  const transportPayBy = String(details.transportPayBy ?? details['Transport Pay By'] ?? parsedExisting.payBy ?? '').trim();
  const transportAmountRaw = details.transportAmount ?? details['Transport Amount'] ?? parsedExisting.amount;
  const serializedTransporter = serializeTransporter({
    name: transporterName,
    payBy: transportPayBy,
    amount: transportAmountRaw,
  });
  const lrNumber = String(details['LR Number'] ?? details.lrNumber ?? '').trim();
  const vehicleNumber = String(details['Vehicle Number'] ?? details.vehicleNumber ?? '').trim();
  const dispatchDateRaw = String(details['Dispatch Date'] ?? details.dispatchDate ?? '').trim();
  const dispatchAddress = String(details['Dispatch Address'] ?? details.dispatchAddress ?? '').trim();
  const remark = String(details.Remark ?? details.remark ?? '').trim();

  if (!transporterName && !lrNumber && !vehicleNumber) {
    return { success: false, error: 'Enter at least Transporter, LR Number, or Vehicle Number.' };
  }

  const { readTransaction } = await import('@/lib/fulfillment/service');
  const tx = await readTransaction(['Dispatch', 'Activity_Log']);
  const row = tx.db.Dispatch.find((r) => parseText(r['Dispatch ID']) === id);
  if (!row) {
    return { success: false, error: 'Dispatch not found.' };
  }
  const status = parseText(row['Dispatch Status']).toLowerCase();
  if (['cancelled', 'canceled', 'reversed'].includes(status)) {
    return { success: false, error: 'Cannot update a cancelled or reversed dispatch.' };
  }

  const values = {
    Transporter: serializedTransporter,
    'LR Number': lrNumber,
    'Vehicle Number': vehicleNumber,
    'Dispatch Address': dispatchAddress,
    Remark: remark,
  };
  if (dispatchDateRaw) {
    values['Dispatch Date'] = dispatchDateRaw;
  }

  const now = new Date().toISOString();
  const ops = [
    { sheet: 'Dispatch', index: row._index, values },
    {
      sheet: 'Activity_Log',
      values: {
        'Activity ID': crypto.randomUUID(),
        'Entity Type': 'Dispatch',
        'Entity ID': id,
        'Order ID': parseText(row['Order ID']),
        Action: 'Dispatch details recorded',
        'Old Status': parseText(row['Dispatch Status']),
        'New Status': 'Ready for Delivery',
        'Performed By': user,
        Department: 'Dispatch',
        Timestamp: now,
        Remark: JSON.stringify({ transporter: serializedTransporter, lrNumber, vehicleNumber }),
      },
    },
  ];
  await tx.commit(ops);
  const orderId = parseText(row['Order ID']);
  if (orderId) {
    try {
      const { triggerEmailNotification, EMAIL_EVENTS } = await import('@/lib/email/emailService');
      let dispatchItems = [];
      try {
        const diTx = await readTransaction(['Dispatch_Items']);
        dispatchItems = (diTx.db.Dispatch_Items || [])
          .filter((di) => parseText(di['Dispatch ID']) === id && !/^(cancelled|canceled|reversed)$/i.test(parseText(di.Status)))
          .map((di) => ({
            partNo: parseText(di['Part No']),
            description: parseText(di.Description),
            uom: parseText(di.UOM),
            qty: parseNumberOrZero(di['Dispatched Qty']),
          }));
      } catch (_) {}
      await triggerEmailNotification({
        event: EMAIL_EVENTS.DELIVERY_READY,
        orderId,
        previousStage: 'Dispatch',
        newStage: 'Delivery',
        batchId: id,
        dispatchId: id,
        recordData: {
          orderId,
          dispatchId: id,
          transporter: transporterName,
          transportPayBy,
          transportAmount: transportAmountRaw,
          lrNumber,
          vehicleNumber,
          dispatchAddress,
          updatedBy: user,
        },
        itemsOverride: dispatchItems.length > 0 ? dispatchItems : null,
        extraDetails: {
          user,
          isPartial: true,
          batchId: id,
          transporter: transporterName,
          transportPayBy,
          transportAmount: transportAmountRaw,
          lrNumber,
          vehicleNumber,
          dispatchAddress,
        },
      });
    } catch (emailErr) {
      console.error('[dispatch] Non-fatal DELIVERY_READY email trigger error:', emailErr.message);
    }
  }
  return { success: true, dispatchId: id, orderId };
}

export async function updateDispatch(dispatchId, updates, user = 'System') {
  if (/^(FI|FL|FP|FD|FV)-/.test(String(dispatchId))) throw new Error('Use the order fulfillment controls for this record.');
  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.DISPATCH, { forceRefresh: true });

  const target = String(dispatchId || '').trim().toLowerCase();
  let rowIndex = -1;
  let oldStatus = '';
  let matchedRowObj = null;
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
      matchedRowObj = rowObj;
      break;
    }
  }

  if (rowIndex === -1 || !matchedRowObj) {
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

  // Normalize Transporter JSON when payBy/amount are provided alongside name
  if (
    updates.Transporter !== undefined ||
    updates.transporter !== undefined ||
    updates.transportPayBy !== undefined ||
    updates.transportAmount !== undefined
  ) {
    const parsedT = parseTransporter(updates.Transporter ?? updates.transporter ?? matchedRowObj['Transporter']);
    const payBy = updates.transportPayBy !== undefined ? updates.transportPayBy : parsedT.payBy;
    const amount = updates.transportAmount !== undefined ? updates.transportAmount : parsedT.amount;
    safeUpdates.Transporter = serializeTransporter({
      name: parsedT.name,
      payBy,
      amount,
    });
  }

  if (String(matchedRowObj['Dispatch ID']).startsWith('AD-')) {
    delete safeUpdates['Invoice ID'];
    delete safeUpdates['Dispatch Qty'];
    if (String(safeUpdates['Dispatch Status']).toLowerCase()==='completed') {
      const {completeReservedDispatch}=await import('@/lib/accounts/service');
      const result=await completeReservedDispatch(matchedRowObj['Dispatch ID'],safeUpdates,user);
      invalidateInventoryCache();
      return result;
    }
    if (safeUpdates['Dispatch Status'] && safeUpdates['Dispatch Status']!==oldStatus) throw new Error('Cannot reset reserved dispatch');
  }
  const newStatus = safeUpdates['Dispatch Status'] || '';
  const completingNow =
    newStatus.toLowerCase() === 'completed' && oldStatus.toLowerCase() !== 'completed';

  if (newStatus && newStatus.toLowerCase() === 'completed') {
    if (!safeUpdates['Approved By'] || !safeUpdates['Approved By'].trim()) {
      safeUpdates['Approved By'] = user || 'Admin';
    }
  }

  if (completingNow) {
    const orderId = parseText(matchedRowObj['Order ID'] || matchedRowObj['order id']);
    if (orderId) {
      try {
        const rawItems = parseText(matchedRowObj['Items Detail'] || matchedRowObj['items detail']);
        let plannedItems = [];
        if (rawItems) {
          try {
            const parsed = JSON.parse(rawItems);
            if (Array.isArray(parsed)) plannedItems = parsed;
          } catch { /* fallback below */ }
        }
        const existingItems = await getOrderItems(orderId);
        const itemUpdates = [];
        const candidates = plannedItems.length > 0
          ? plannedItems
          : existingItems.map((item) => ({
              orderItemId: item.orderItemId,
              partNo: item.partNo,
              dispatchQty: Math.max((item.requiredQty || item.orderedQty || 0) - (item.dispatchedQty || 0), 0),
            }));
        const tallyHolds = await tallyHoldsFor(candidates);
        safeUpdates.Remark = JSON.stringify({ note: safeUpdates.Remark || matchedRowObj.Remark || '', tallyHolds });

        for (const planned of candidates) {
          const existingItem = existingItems.find(
            (i) => i.orderItemId === planned.orderItemId || (planned.partNo && i.partNo === planned.partNo)
          );
          if (!existingItem) continue;
          const ordered = existingItem.requiredQty || existingItem.orderedQty || 0;
          const alreadyDispatched = existingItem.dispatchedQty || 0;
          const remaining = Math.max(ordered - alreadyDispatched, 0);
          const qtyToApply = Math.min(parseNumberOrZero(planned.dispatchQty), remaining);
          if (qtyToApply <= 0) continue;

          itemUpdates.push({
            rowIndex: existingItem.__rowIndex,
            values: { 'Dispatched Qty': alreadyDispatched + qtyToApply },
            expectedId: existingItem.orderItemId,
          });
        }

        if (itemUpdates.length > 0) {
          await updateRows(SHEET_NAMES.ORDER_ITEMS, itemUpdates, { expectedIdColumn: 'Order Item ID' });
        }
      } catch (err) {
        throw new Error('Cannot complete dispatch until fresh Tally stock and order quantities are valid: ' + err.message);
      }
    }
  }

  await updateRow(SHEET_NAMES.DISPATCH, rowIndex, safeUpdates);
  invalidateAllSheetsCache();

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
  if (/^(FI|FL|FP|FD|FV)-/.test(String(dispatchId))) throw new Error('Use the order fulfillment controls for this record.');
  const dispatchObj = await getDispatch(dispatchId);
  if (!dispatchObj) {
    return { success: false, error: 'Dispatch record not found' };
  }

  const orderId = dispatchObj.orderId;
  if (!orderId) {
    return { success: false, error: 'Order ID is missing on this dispatch record' };
  }

  if ((dispatchObj.dispatchStatus || '').toLowerCase() !== 'completed') {
    await updateDispatch(
      dispatchObj.dispatchId,
      { 'Dispatch Status': 'Completed', 'Approved By': user },
      user
    );
  }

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
    if(dispatchObj.dispatchId.startsWith('AD-')) throw err;
    console.warn('[dispatch] Could not create Delivery record:', err.message);
  }

  if (dispatchObj.dispatchId.startsWith('AD-')&&!deliveryId) throw new Error('Delivery not created. Retry this dispatch.');
  if (orderId) {
    try {
      const orderRows = await getRows(SHEET_NAMES.ORDERS);
      const orderRow = orderRows.find((r) => parseText(r['Order ID'] || r['order id']) === orderId);
      const currentStatus = orderRow ? normalizeLifecycle(parseText(orderRow['Order Status'] || orderRow['order status'])) : '';
      if (currentStatus !== LIFECYCLE.DELIVERED && currentStatus !== LIFECYCLE.PARTIALLY_DELIVERED && currentStatus !== LIFECYCLE.CLOSED) {
        await setOrderLifecycle(orderId, LIFECYCLE.DELIVERY, user, { force: true });
      }
    } catch (err) {
      if(dispatchObj.dispatchId.startsWith('AD-')) throw err;
      console.warn('[dispatch] Could not advance order lifecycle to Delivery:', err.message);
    }
  }

  invalidateAllSheetsCache();

  if (orderId) {
    try {
      const { triggerEmailNotification, EMAIL_EVENTS } = await import('@/lib/email/emailService');
      await triggerEmailNotification({
        event: EMAIL_EVENTS.DELIVERY_READY,
        orderId,
        previousStage: 'Dispatch',
        newStage: 'Delivery',
        batchId: dispatchObj.dispatchId,
        dispatchId: dispatchObj.dispatchId,
        deliveryId,
        recordData: {
          orderId,
          customerName: dispatchObj.customerName || '',
          dispatchId: dispatchObj.dispatchId,
          transporter: dispatchObj.transporter || '',
          transportPayBy: dispatchObj.transportPayBy || '',
          transportAmount: dispatchObj.transportAmount,
          lrNumber: dispatchObj.lrNumber || '',
          vehicleNumber: dispatchObj.vehicleNumber || '',
          dispatchAddress: dispatchObj.dispatchAddress || '',
          updatedBy: user,
        },
        extraDetails: {
          user,
          batchId: dispatchObj.dispatchId,
          transporter: dispatchObj.transporter || '',
          transportPayBy: dispatchObj.transportPayBy || '',
          transportAmount: dispatchObj.transportAmount,
          lrNumber: dispatchObj.lrNumber || '',
          vehicleNumber: dispatchObj.vehicleNumber || '',
          dispatchAddress: dispatchObj.dispatchAddress || '',
        },
      });
    } catch (emailErr) {
      console.error('[dispatch] Non-fatal DELIVERY_READY email trigger error:', emailErr.message);
    }
  }

  return {
    success: true,
    dispatchId: dispatchObj.dispatchId,
    orderId,
    deliveryId,
    orderLifecycle: 'Delivery',
  };
}
