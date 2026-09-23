import { readSheet, getRows, appendRows, updateRow } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function todayISODate() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

function serializePurchaseOrder(row) {
  return {
    purchaseOrderId: parseText(row['Purchase Order ID']),
    poNumber: parseText(row['PO Number']),
    materialRequestId: parseText(row['Material Request ID']),
    supplierId: parseText(row['Supplier ID']),
    supplierName: parseText(row['Supplier Name']),
    poDate: normalizeExcelDate(row['PO Date']) || parseText(row['PO Date']) || '',
    expectedDeliveryDate: normalizeExcelDate(row['Expected Delivery Date']) || parseText(row['Expected Delivery Date']) || '',
    paymentTerms: parseText(row['Payment Terms']),
    deliveryTerms: parseText(row['Delivery Terms']),
    totalBasicAmount: parseNumber(row['Total Basic Amount']),
    gstAmount: parseNumber(row['GST Amount']),
    totalAmount: parseNumber(row['Total Amount']),
    poStatus: parseText(row['PO Status']) || 'Draft',
    createdBy: parseText(row['Created By']),
    approvedBy: parseText(row['Approved By']),
    approvalDate: normalizeExcelDate(row['Approval Date']) || parseText(row['Approval Date']) || '',
    remark: parseText(row['Remark']),
    createdDate: normalizeExcelDate(row['Created Date']) || parseText(row['Created Date']) || '',
    updatedDate: normalizeExcelDate(row['Updated Date']) || parseText(row['Updated Date']) || '',
    __rowIndex: row.__rowIndex,
  };
}

function serializePurchaseOrderItem(row) {
  return {
    poItemId: parseText(row['PO Item ID']),
    purchaseOrderId: parseText(row['Purchase Order ID']),
    materialRequestId: parseText(row['Material Request ID']),
    orderId: parseText(row['Order ID']),
    orderItemId: parseText(row['Order Item ID']),
    partNo: parseText(row['Part No']),
    description: parseText(row['Description']),
    orderedQty: parseNumber(row['Ordered Qty']),
    receivedQty: parseNumber(row['Received Qty']),
    pendingQty: parseNumber(row['Pending Qty']),
    purchaseRate: parseNumber(row['Purchase Rate']),
    gstRate: parseNumber(row['GST Rate']),
    basicAmount: parseNumber(row['Basic Amount']),
    gstAmount: parseNumber(row['GST Amount']),
    totalAmount: parseNumber(row['Total Amount']),
    expectedDate: normalizeExcelDate(row['Expected Date']) || parseText(row['Expected Date']) || '',
    itemStatus: parseText(row['Item Status']) || 'Pending',
    remark: parseText(row['Remark']),
    __rowIndex: row.__rowIndex,
  };
}

export async function getPurchaseOrders({ status } = {}) {
  const rows = await getRows(SHEET_NAMES.PURCHASE_ORDERS);
  let list = rows.filter((r) => String(r['Purchase Order ID'] || '').trim() !== '');

  if (status) {
    const wanted = status.toLowerCase();
    list = list.filter((r) => parseText(r['PO Status']).toLowerCase() === wanted);
  }

  list.sort((a, b) => {
    const dateCmp = String(b['PO Date'] || '').localeCompare(String(a['PO Date'] || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b['Created Date'] || '').localeCompare(String(a['Created Date'] || ''));
  });

  return list.map(serializePurchaseOrder);
}

export async function getPurchaseOrder(poId) {
  const rows = await getRows(SHEET_NAMES.PURCHASE_ORDERS);
  const row = rows.find((r) => parseText(r['Purchase Order ID']) === poId);
  return row ? serializePurchaseOrder(row) : null;
}

export async function getPurchaseOrderItems(poId) {
  const rows = await getRows(SHEET_NAMES.PURCHASE_ORDER_ITEMS);
  const items = rows.filter((r) => parseText(r['Purchase Order ID']) === poId);
  return items.map(serializePurchaseOrderItem);
}

export async function createPurchaseOrder(materialRequestId, user = 'System') {
  const today = todaySheetDate();
  const todayISO = todayISODate();

  const { dataRows: mrDataRows, headerIndex: mrHeaderIndex } = await readSheet(SHEET_NAMES.MATERIAL_REQUESTS, { forceRefresh: true });
  let mrRow = null;
  for (const rowArray of mrDataRows) {
    const rowObj = {};
    mrHeaderIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = rowArray[colIndex];
    });
    if (parseText(rowObj['Material Request ID']) === materialRequestId) {
      mrRow = rowObj;
      break;
    }
  }
  
  if (!mrRow) {
    return { success: false, error: 'Material Request not found' };
  }

  const mr = serializeMaterialRequest(mrRow);

  if (mr.status.toLowerCase() === 'cancelled') {
    return { success: false, error: 'Cannot create PO for cancelled Material Request' };
  }

  if (mr.procurementType.toLowerCase() !== 'purchase') {
    return { success: false, error: 'Material Request is not for Purchase procurement' };
  }

  if (mr.shortQty <= 0) {
    return { success: false, error: 'Short Qty is zero or negative' };
  }

  // Order-level MRs (no single part) are arranged via the MR's Arrangement
  // Details section — they must not enter the legacy part-level PO flow.
  if (!mr.partNo) {
    return {
      success: false,
      error: 'This is an order-level Material Request. Record arrangement details (Arranging From / Order Number / Order Date) on the Material Request instead of creating a part-level Purchase Order.',
    };
  }

  const existingPOs = await getRows(SHEET_NAMES.PURCHASE_ORDERS);
  const duplicatePO = existingPOs.find((row) => 
    parseText(row['Material Request ID']) === materialRequestId &&
    parseText(row['PO Status']).toLowerCase() !== 'cancelled'
  );

  if (duplicatePO) {
    return { 
      success: false, 
      error: `Purchase Order already exists for this Material Request: ${parseText(duplicatePO['PO Number'])}`,
      existingPOId: parseText(duplicatePO['Purchase Order ID']),
      existingPONumber: parseText(duplicatePO['PO Number'])
    };
  }

  const orderItemsRows = await getRows(SHEET_NAMES.ORDER_ITEMS);
  const orderItemRow = orderItemsRows.find((r) => parseText(r['Order Item ID']) === mr.orderItemId);
  
  let orderId = '';
  if (orderItemRow) {
    orderId = parseText(orderItemRow['Order ID']);
  } else if (mr.orderId) {
    orderId = mr.orderId;
  }

  const poId = await generateId(SHEET_NAMES.PURCHASE_ORDERS);
  
  const poNumber = `PO-${todayISO.replace(/-/g, '')}-${poId.split('-').pop()}`;

  const orderedQty = mr.shortQty;
  const purchaseRate = 0;
  const gstRate = 0;
  const basicAmount = orderedQty * purchaseRate;
  const gstAmount = basicAmount * gstRate / 100;
  const totalAmount = basicAmount + gstAmount;

  const poRow = {
    'Purchase Order ID': poId,
    'PO Number': poNumber,
    'Material Request ID': materialRequestId,
    'Supplier ID': '',
    'Supplier Name': '',
    'PO Date': today,
    'Expected Delivery Date': '',
    'Payment Terms': '',
    'Delivery Terms': '',
    'Total Basic Amount': basicAmount,
    'GST Amount': gstAmount,
    'Total Amount': totalAmount,
    'PO Status': 'Draft',
    'Created By': user,
    'Approved By': '',
    'Approval Date': '',
    'Remark': '',
  };

  await appendRows(SHEET_NAMES.PURCHASE_ORDERS, [poRow]);

  const poItemId = await generateId(SHEET_NAMES.PURCHASE_ORDER_ITEMS);

  const poItemRow = {
    'PO Item ID': poItemId,
    'Purchase Order ID': poId,
    'Material Request ID': materialRequestId,
    'Order ID': orderId,
    'Order Item ID': mr.orderItemId,
    'Part No': mr.partNo,
    'Description': mr.description,
    'Ordered Qty': orderedQty,
    'Received Qty': 0,
    'Pending Qty': orderedQty,
    'Purchase Rate': purchaseRate,
    'GST Rate': gstRate,
    'Basic Amount': basicAmount,
    'GST Amount': gstAmount,
    'Total Amount': totalAmount,
    'Expected Date': mr.expectedDate,
    'Item Status': 'Pending',
    'Remark': '',
  };

  await appendRows(SHEET_NAMES.PURCHASE_ORDER_ITEMS, [poItemRow]);

  logActivity({
    type: 'Purchase Order Created',
    user,
    message: `Purchase Order ${poNumber} created from Material Request ${materialRequestId}, Part ${mr.partNo}, Qty ${orderedQty}`,
    meta: { entityType: 'Purchase Orders', department: 'Purchase', entityId: poId, materialRequestId },
  });

  return {
    success: true,
    poId,
    poNumber,
    materialRequestId,
    orderedQty,
    partNo: mr.partNo,
  };
}

export async function updatePurchaseOrder(poId, updates, user = 'System') {
  const today = todaySheetDate();

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.PURCHASE_ORDERS, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Purchase Order ID']) === poId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['PO Status']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Purchase Order not found' };
  }

  const allowedFields = [
    'Supplier ID', 'Supplier Name', 'Expected Delivery Date', 'Payment Terms', 
    'Delivery Terms', 'PO Status', 'Approved By', 'Approval Date', 'Remark'
  ];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  await updateRow(SHEET_NAMES.PURCHASE_ORDERS, rowIndex, safeUpdates);

  const newStatus = safeUpdates['PO Status'] || '';
  logActivity({
    type: 'Purchase Order Updated',
    user,
    message: `Purchase Order ${poId} updated`,
    meta: {
      entityType: 'Purchase Orders',
      department: 'Purchase',
      entityId: poId,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
    },
  });

  return { success: true, poId };
}

export async function updatePurchaseOrderItem(poItemId, updates, user = 'System') {
  const today = todaySheetDate();

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.PURCHASE_ORDER_ITEMS, { forceRefresh: true });

  let rowIndex = -1;
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['PO Item ID']) === poItemId) {
      rowIndex = i;
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Purchase Order Item not found' };
  }

  const allowedFields = ['Ordered Qty', 'Received Qty', 'Pending Qty', 'Purchase Rate', 'GST Rate', 'Expected Date', 'Item Status', 'Remark'];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  if ('Purchase Rate' in safeUpdates || 'GST Rate' in safeUpdates || 'Ordered Qty' in safeUpdates) {
    const poItemRows = await getRows(SHEET_NAMES.PURCHASE_ORDER_ITEMS);
    const poItemRow = poItemRows.find((r) => parseText(r['PO Item ID']) === poItemId);
    
    if (poItemRow) {
      const orderedQty = parseNumberOrZero(updates['Ordered Qty'] || poItemRow['Ordered Qty']);
      const purchaseRate = parseNumberOrZero(safeUpdates['Purchase Rate'] || poItemRow['Purchase Rate']);
      const gstRate = parseNumberOrZero(safeUpdates['GST Rate'] || poItemRow['GST Rate']);
      
      const basicAmount = orderedQty * purchaseRate;
      const gstAmount = basicAmount * gstRate / 100;
      const totalAmount = basicAmount + gstAmount;

      safeUpdates['Basic Amount'] = basicAmount;
      safeUpdates['GST Amount'] = gstAmount;
      safeUpdates['Total Amount'] = totalAmount;
    }
  }

  if ('Received Qty' in safeUpdates) {
    const poItemRows = await getRows(SHEET_NAMES.PURCHASE_ORDER_ITEMS);
    const poItemRow = poItemRows.find((r) => parseText(r['PO Item ID']) === poItemId);
    if (poItemRow) {
      const orderedQty = parseNumberOrZero(poItemRow['Ordered Qty']);
      const receivedQty = parseNumberOrZero(safeUpdates['Received Qty']);
      safeUpdates['Pending Qty'] = Math.max(orderedQty - receivedQty, 0);
      if (receivedQty >= orderedQty) {
        safeUpdates['Item Status'] = 'Received';
      } else if (receivedQty > 0) {
        safeUpdates['Item Status'] = 'Partial';
      }
    }
  }

  await updateRow(SHEET_NAMES.PURCHASE_ORDER_ITEMS, rowIndex, safeUpdates);

  logActivity({
    type: 'PO Item Updated',
    user,
    message: `PO Item ${poItemId} updated`,
    meta: {
      entityType: 'Purchase Order Items',
      department: 'Purchase',
      entityId: poItemId,
      oldStatus: safeUpdates['Item Status'] || '',
      newStatus: safeUpdates['Item Status'] || '',
    },
  });

  return { success: true, poItemId };
}

function serializeMaterialRequest(row) {
  return {
    mrId: parseText(row['Material Request ID']),
    orderId: parseText(row['Order ID']),
    orderItemId: parseText(row['Order Item ID']),
    partNo: parseText(row['Part No']),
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
    procurementType: 'Purchase',
    __rowIndex: row.__rowIndex,
  };
}
