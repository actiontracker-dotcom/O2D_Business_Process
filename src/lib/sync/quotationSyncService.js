import { readSheet, getRows, appendRow, appendRows, updateRow, updateRows, findRows, findById } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES, ID_COLUMNS } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseText, parseNumber, resolveEffectivePrice } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { upsertCustomer } from '@/lib/customers/customersService';
import { checkOrderStock } from '@/lib/orders/ordersService';
import { triggerEmailNotification, EMAIL_EVENTS } from '@/lib/email/emailService';

const SYNC_SOURCE = 'O2D_Quotation';

// In-process mutex so concurrent sync requests are serialized.
let syncQueue = Promise.resolve();

/**
 * Validates the incoming payload from Quotation Software.
 * Returns { valid, error } — error is a string message when valid=false.
 */
function validatePayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'Payload must be a JSON object' };
  }
  if (!payload.quotationNo || typeof payload.quotationNo !== 'string' || !payload.quotationNo.trim()) {
    return { valid: false, error: 'quotationNo is required and must be a non-empty string' };
  }
  if (!payload.items || !Array.isArray(payload.items) || payload.items.length === 0) {
    return { valid: false, error: 'items must be a non-empty array' };
  }
  for (let i = 0; i < payload.items.length; i++) {
    const item = payload.items[i];
    if (!item.partNo || typeof item.partNo !== 'string' || !item.partNo.trim()) {
      return { valid: false, error: `items[${i}].partNo is required` };
    }
    if (item.qty !== undefined && (typeof item.qty !== 'number' || item.qty < 0)) {
      return { valid: false, error: `items[${i}].qty must be a non-negative number` };
    }
  }
  return { valid: true, error: null };
}

/**
 * Main entry point. Syncs a single Won quotation from the Quotation Software
 * into O2D as Customers + Orders + Order_Items.
 *
 * Idempotency:
 *   - Order: matched by Quotation No alone (immutable, auto-generated).
 *   - Items: matched by Quotation No + Item Index (within that order).
 *   - Re-sync overwrites all writable item fields; process-only fields are preserved.
 *
 * Returns { orderId, customerId, orderCreated, itemsCreated, itemsUpdated, skippedItems }.
 */
export async function syncQuotation(quotationPayload, performedBy = 'System', options = {}) {
  const run = syncQueue.then(() => doSyncQuotation(quotationPayload, performedBy, options));
  syncQueue = run.catch(() => {});
  return run;
}

async function doSyncQuotation(payload, performedBy, options = {}) {
  const { valid, error } = validatePayload(payload);
  if (!valid) throw new Error(error);

  const quotationNo = payload.quotationNo.trim();
  const customerInfo = payload.customer || {};
  const items = payload.items || [];
  const orderId = payload.orderId || '';
  const orderDate = payload.orderDate || new Date().toISOString().slice(0, 10);
  const orderReceivedDate = payload.orderReceivedDate || '';
  const expectedDeliveryDate =
    parseText(payload.expectedDeliveryDate) ||
    parseText(payload.expected_delivery_date) ||
    parseText(payload.deliveryDate) ||
    parseText(payload.expectedDelivery) ||
    parseText(customerInfo.expectedDeliveryDate) ||
    parseText(customerInfo.expected_delivery_date) ||
    parseText(customerInfo.deliveryDate) ||
    parseText(customerInfo.expectedDelivery) ||
    '';

  // ── 1. Customer create-or-match ──
  let existingCustomerIds = [];
  try {
    const rows = await getRows(SHEET_NAMES.CUSTOMERS);
    existingCustomerIds = rows.map((r) => parseText(r['Customer ID'])).filter(Boolean);
  } catch { /* empty sheet = no IDs yet */ }

  const { customerId, isNew: customerIsNew } = await upsertCustomer({
    customerName: customerInfo.customerName || '',
    gstNo: customerInfo.gstNo || '',
    fullAddressWithGST: customerInfo.fullAddressWithGST || '',
    address: customerInfo.address || '',
    stateName: customerInfo.stateName || '',
    stateCode: customerInfo.stateCode || '',
    contactPerson: customerInfo.contactPerson || '',
    contactNumber: customerInfo.contactNumber || '',
    designation: customerInfo.designation || '',
    email: customerInfo.email || '',
    emailCC: customerInfo.emailCC || '',
    location: customerInfo.location || '',
    userID: customerInfo.userID || '',
    engineerRemark: customerInfo.engineerRemark || '',
    division: customerInfo.division || '',
    sourceOfEnquiry: customerInfo.sourceOfEnquiry || '',
    enquiryGeneratedBy: customerInfo.enquiryGeneratedBy || '',
    quotationNo,
    validity: customerInfo.validity || '',
    quotationDate: customerInfo.quotationDate || '',
    partyRefNo: customerInfo.partyRefNo || '',
    partyRefDt: customerInfo.partyRefDt || '',
    paymentTerms: payload.paymentTerms || '',
    quotationValidity: customerInfo.quotationValidity || '',
    termsOfDelivery: payload.termsOfDelivery || '',
    quotationFollowupBy: customerInfo.quotationFollowupBy || '',
    partNumber: customerInfo.partNumber || '',
    partDescriptions: customerInfo.partDescriptions || '',
    hsnCode: customerInfo.hsnCode || '',
    uom: customerInfo.uom || '',
    gstRate: customerInfo.gstRate || '',
    quantity: customerInfo.quantity || '',
    unitPrice: customerInfo.unitPrice || '',
    otherRate: customerInfo.otherRate || '',
    disc: customerInfo.disc || '',
    subAmount: customerInfo.subAmount || '',
    totalAmount: customerInfo.totalAmount || '',
    basicTotalAmount: customerInfo.basicTotalAmount || '',
    availability: customerInfo.availability || '',
    priceWEF: customerInfo.priceWEF || '',
    liveStock: customerInfo.liveStock || '',
    gstAmount: customerInfo.gstAmount || '',
    orderFollowupSummary: customerInfo.orderFollowupSummary || '',
    nextFollowupDate: customerInfo.nextFollowupDate || '',
    numberOfFollowup: customerInfo.numberOfFollowup || '',
    nextFollowupStatus: customerInfo.nextFollowupStatus || '',
    orderStatus: customerInfo.orderStatus || 'Won',
    orderReceivedDate: orderReceivedDate || '',
    remarkForOrderReceived: customerInfo.remarkForOrderReceived || '',
    orderNumber: customerInfo.orderNumber || '',
    existingCustomerIds,
  });

  // Calculate order totals from items payload
  let orderValue = 0;
  let gstAmountTotal = 0;
  let totalOrderAmount = 0;
  for (const item of items) {
    const qty = item.qty || 0;
    const effectivePrice = resolveEffectivePrice(item.unitPrice, item.otherRate);
    const gstRate = item.gstRate || 0;
    const discount = item.discount || 0;
    const basicAmount = Math.max(0, qty * effectivePrice - discount);
    const gst = basicAmount * (gstRate / 100);
    orderValue += basicAmount;
    gstAmountTotal += gst;
    totalOrderAmount += basicAmount + gst;
  }

  // ── 2. Find or create Order ──
  let existingOrderIds = [];
  let existingOrderRow = null;
  try {
    const rows = await getRows(SHEET_NAMES.ORDERS);
    existingOrderIds = rows.map((r) => parseText(r['Order ID'])).filter(Boolean);
    existingOrderRow = rows.find(
      (r) => parseText(r['Quotation No']).trim() === quotationNo && parseText(r['Order ID']).trim() !== ''
    ) || null;
  } catch { /* first order */ }

  if (existingOrderRow?.['Fulfillment Mode']) return { orderId: existingOrderRow['Order ID'], skipped: true, reason: 'Fulfillment started; original order values are protected.' };

  let orderIdFinal;
  let orderCreated = false;

  if (existingOrderRow) {
    orderIdFinal = parseText(existingOrderRow['Order ID']);
    // Update writable fields on existing order (preserve process-only fields)
    await updateOrderExternalFields(orderIdFinal, existingOrderRow, {
      customerId,
      customerName: customerInfo.customerName || parseText(existingOrderRow['Customer Name']),
      orderDate,
      orderReceivedDate: orderReceivedDate || parseText(existingOrderRow['Order Received Date']),
      paymentTerms: payload.paymentTerms || parseText(existingOrderRow['Payment Terms']),
      termsOfDelivery: payload.termsOfDelivery || parseText(existingOrderRow['Terms Of Delivery']),
      sourceOfEnquiry: customerInfo.sourceOfEnquiry || parseText(existingOrderRow['Source Of Enquiry']),
      division: customerInfo.division || parseText(existingOrderRow['Division']),
      orderNumber: customerInfo.orderNumber || parseText(existingOrderRow['Order Number']),
      salesPerson: customerInfo.quotationFollowupBy || parseText(existingOrderRow['Sales Person']),
      externalRef: quotationNo,
      orderValue,
      gstAmount: gstAmountTotal,
      totalOrderAmount,
      ...(expectedDeliveryDate ? { expectedDeliveryDate } : {}),
    });
  } else {
    orderIdFinal = await generateId(SHEET_NAMES.ORDERS, existingOrderIds);
    await createOrder(orderIdFinal, {
      quotationNo,
      customerId,
      customerName: customerInfo.customerName || '',
      orderDate,
      orderReceivedDate: orderReceivedDate || '',
      expectedDeliveryDate,
      paymentTerms: payload.paymentTerms || '',
      termsOfDelivery: payload.termsOfDelivery || '',
      sourceOfEnquiry: customerInfo.sourceOfEnquiry || '',
      division: customerInfo.division || '',
      orderNumber: customerInfo.orderNumber || '',
      salesPerson: customerInfo.quotationFollowupBy || '',
      externalRef: quotationNo,
      createdBy: performedBy,
      orderValue,
      gstAmount: gstAmountTotal,
      totalOrderAmount,
    });
    orderCreated = true;
  }

  // ── 3. Items: create / update / skip ──
  // Terminal protection: never mutate items on Cancelled/Delivered/Closed orders
  const existingStatus = String(existingOrderRow?.['Order Status'] || '').trim().toLowerCase();
  const orderTerminal = !!existingOrderRow?.['Accounts Record'] || existingStatus === 'cancelled' || existingStatus === 'delivered' || existingStatus === 'closed';

  let existingItems = [];
  if (!orderTerminal) {
    try {
      const rows = await getRows(SHEET_NAMES.ORDER_ITEMS);
      existingItems = rows.filter(
        (r) => parseText(r['Order ID']).trim() === orderIdFinal
      );
    } catch { /* no items yet */ }
  }

  const existingItemIds = existingItems.map((r) => parseText(r['Order Item ID'])).filter(Boolean);
  let itemsCreated = 0;
  let itemsUpdated = 0;
  let skippedItems = 0;
  let currentExistingItemIds = [...existingItemIds];

  if (orderTerminal) {
    skippedItems = items.length;
  } else {
    // Phase 1 (pure, no I/O): match each incoming item to its existing row and
    // build either a batched field update or a new row to append. ID generation
    // is pure math against the running existingIds list, so generated IDs are
    // identical to the historical sequential per-item flow.
    const itemUpdates = [];
    const rowsToCreate = [];
    const matchedRowIndexes = new Set();
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const itemIndex = item.itemIndex !== undefined ? item.itemIndex : idx;

      // Match existing item by Quotation No + Item Index, or by position / partNo within this order
      const existing = existingItems.find((r, eIdx) => {
        if (r.__rowIndex !== undefined && matchedRowIndexes.has(r.__rowIndex)) return false;
        const ref = parseText(r['External Ref']);
        const extIdx = parseText(r['External Item Index']);
        if (ref && extIdx !== '') {
          return ref === quotationNo && String(extIdx) === String(itemIndex);
        }
        return String(eIdx) === String(itemIndex) || (item.partNo && parseText(r['Part No']).trim().toLowerCase() === item.partNo.trim().toLowerCase());
      });

      if (existing) {
        if (existing.__rowIndex !== undefined) matchedRowIndexes.add(existing.__rowIndex);
        const update = buildItemFieldUpdate(existing, item);
        if (update) itemUpdates.push(update);
        itemsUpdated++;
      } else {
        const itemId = await generateId(SHEET_NAMES.ORDER_ITEMS, currentExistingItemIds);
        currentExistingItemIds.push(itemId);
        rowsToCreate.push(buildItemRow(itemId, orderIdFinal, customerId, item, itemIndex, quotationNo));
        itemsCreated++;
      }
    }

    // Phase 2: apply all field updates in ONE verified batched write, then all
    // new rows in ONE batched append (appendRows is purely additive, so it can
    // never disturb the row positions the updates above were verified against).
    if (itemUpdates.length > 0) {
      await updateRows(SHEET_NAMES.ORDER_ITEMS, itemUpdates, { expectedIdColumn: 'Order Item ID' });
    }
    if (rowsToCreate.length > 0) {
      await appendRows(SHEET_NAMES.ORDER_ITEMS, rowsToCreate);
    }
  }

  // ── 4. Auto stock check → stage set from shortage (protected statuses preserved) ──
  if (!orderTerminal && !options.skipStockCheck) {
    try {
      await checkOrderStock(orderIdFinal, performedBy);
    } catch (err) {
      console.warn(`[O2D] Auto stock check failed for ${orderIdFinal}:`, err.message);
    }
  }

  // ── 5. Log activity ──
  await logActivity({
    type: 'QUOTATION_SYNC',
    user: performedBy,
    message: `Synced quotation ${quotationNo} → Order ${orderIdFinal}`,
    meta: {
      entityType: 'Order',
      entityId: orderIdFinal,
      orderId: orderIdFinal,
      oldStatus: '',
      newStatus: orderCreated ? 'Created' : 'Updated',
    },
  });

  return {
    orderId: orderIdFinal,
    customerId,
    customerIsNew,
    orderCreated,
    itemsCreated,
    itemsUpdated,
    skippedItems,
  };
}

// ── Internal helpers ──

async function createOrder(orderId, data) {
  const now = new Date().toISOString();
  await appendRow(SHEET_NAMES.ORDERS, {
    'Order ID': orderId,
    'Quotation No': data.quotationNo,
    'Customer ID': data.customerId,
    'Customer Name': data.customerName,
    'Order Date': data.orderDate,
    'Order Received Date': data.orderReceivedDate,
    'Sales Person': data.salesPerson || '',
    'Division': data.division || '',
    'Source Of Enquiry': data.sourceOfEnquiry || '',
    'Payment Terms': data.paymentTerms,
    'Terms Of Delivery': data.termsOfDelivery,
    'Order Number': data.orderNumber || '',
    'Expected Delivery Date': data.expectedDeliveryDate || '',
    'Order Value': data.orderValue || 0,
    'GST Amount': data.gstAmount || 0,
    'Total Order Amount': data.totalOrderAmount || 0,
    // Orders are created from WON quotations, but the O2D operational
    // status starts as Processing. Material Required accepts
    // (Won OR Processing) + shortage during the transition.
    'Order Status': 'Processing',
    'Current Stage': 'Processing',
    'Created By': data.createdBy,
    'Created Date': now,
    'Updated By': data.createdBy,
    'Updated Date': now,
    'External Source': SYNC_SOURCE,
    'External Ref': data.externalRef,
  });

  triggerEmailNotification({
    event: EMAIL_EVENTS.ORDER_WON,
    orderId,
    previousStage: 'Won',
    newStage: 'Processing',
    recordData: {
      customerName: data.customerName,
      orderNumber: data.orderNumber || data.quotationNo,
      orderDate: data.orderDate,
      totalOrderAmount: data.totalOrderAmount,
      orderStatus: 'Processing',
      salesPersonEmail: data.salesPerson,
    },
    extraDetails: { user: data.createdBy || 'Quotation Sync' },
  });
}

async function updateOrderExternalFields(orderId, existingRow, data) {
  const now = new Date().toISOString();
  const rowIndex = existingRow.__rowIndex;
  if (rowIndex === undefined) return;

  // Terminal protection: never touch a Cancelled/Delivered/Closed order's
  // process fields via re-sync. External reference updates are skipped too
  // so quotation sync can never reactivate a cancelled order.
  const currentStatus = String(existingRow['Order Status'] || '').trim().toLowerCase();
  if (existingRow['Accounts Record']) return {};
  if (currentStatus === 'cancelled' || currentStatus === 'delivered' || currentStatus === 'closed') {
    return;
  }

  const orderFields = {
    'Customer ID': data.customerId,
    'Customer Name': data.customerName,
    'Order Date': data.orderDate || parseText(existingRow['Order Date']),
    'Order Received Date': data.orderReceivedDate,
    'Sales Person': data.salesPerson || '',
    'Division': data.division || '',
    'Source Of Enquiry': data.sourceOfEnquiry || '',
    'Payment Terms': data.paymentTerms,
    'Terms Of Delivery': data.termsOfDelivery,
    'Order Number': data.orderNumber || '',
    'Order Value': data.orderValue ?? parseNumber(existingRow['Order Value']) ?? 0,
    'GST Amount': data.gstAmount ?? parseNumber(existingRow['GST Amount']) ?? 0,
    'Total Order Amount': data.totalOrderAmount ?? parseNumber(existingRow['Total Order Amount']) ?? 0,
    'External Ref': data.externalRef,
    'Updated Date': now,
  };
  if (data.expectedDeliveryDate !== undefined) {
    orderFields['Expected Delivery Date'] = data.expectedDeliveryDate || '';
  }
  await updateRow(SHEET_NAMES.ORDERS, rowIndex, orderFields, {
    expectedIdColumn: 'Order ID',
    expectedId: orderId,
  });
}

function buildItemRow(itemId, orderId, customerId, item, itemIndex, quotationNo) {
  const qty = item.qty || 0;
  const unitPrice = item.unitPrice || 0;
  const otherRate = item.otherRate || 0;
  const effectivePrice = resolveEffectivePrice(unitPrice, otherRate);
  const gstRate = item.gstRate || 0;
  const discount = item.discount || 0;
  const basicAmount = Math.max(0, qty * effectivePrice - discount);
  const gstAmount = basicAmount * (gstRate / 100);
  const totalAmount = basicAmount + gstAmount;

  return {
    'Order Item ID': itemId,
    'Order ID': orderId,
    'Customer ID': customerId,
    'Part No': item.partNo || '',
    'Description': item.description || '',
    'HSN Code': item.hsnCode || '',
    'UOM': item.uom || 'NOS',
    'Ordered Qty': qty,
    'Unit Price': unitPrice,
    'Discount': discount,
    'Other Rate': otherRate,
    'GST Rate': gstRate,
    'Basic Amount': basicAmount,
    'GST Amount': gstAmount,
    'Total Amount': totalAmount,
    'External Source': SYNC_SOURCE,
    'External Ref': quotationNo,
    'External Item Index': String(itemIndex),
  };
}

function buildItemFieldUpdate(existingRow, item) {
  const rowIndex = existingRow.__rowIndex;
  if (rowIndex === undefined) return null;

  const qty = item.qty !== undefined ? item.qty : parseNumber(existingRow['Ordered Qty']) || 0;
  const unitPrice = item.unitPrice !== undefined ? item.unitPrice : parseNumber(existingRow['Unit Price']) || 0;
  const otherRate = item.otherRate !== undefined ? item.otherRate : parseNumber(existingRow['Other Rate']) || 0;
  const effectivePrice = resolveEffectivePrice(unitPrice, otherRate);
  const gstRate = item.gstRate !== undefined ? item.gstRate : parseNumber(existingRow['GST Rate']) || 0;
  const discount = item.discount !== undefined ? item.discount : parseNumber(existingRow['Discount']) || 0;
  const basicAmount = Math.max(0, qty * effectivePrice - discount);
  const gstAmount = basicAmount * (gstRate / 100);
  const totalAmount = basicAmount + gstAmount;

  // Only update writable fields — never overwrite Available Qty, Reserved Qty,
  // Short Qty, Fulfillment Type, Item Status, Expected Date
  const values = {};
  if (item.description !== undefined) values['Description'] = item.description;
  if (item.hsnCode !== undefined) values['HSN Code'] = item.hsnCode;
  if (item.uom !== undefined) values['UOM'] = item.uom;
  if (item.qty !== undefined) values['Ordered Qty'] = qty;
  if (item.unitPrice !== undefined) values['Unit Price'] = unitPrice;
  if (item.discount !== undefined) values['Discount'] = discount;
  if (item.otherRate !== undefined) values['Other Rate'] = otherRate;
  if (item.gstRate !== undefined) values['GST Rate'] = gstRate;
  values['Basic Amount'] = basicAmount;
  values['GST Amount'] = gstAmount;
  values['Total Amount'] = totalAmount;

  return {
    rowIndex,
    values,
    expectedId: parseText(existingRow['Order Item ID']),
  };
}
