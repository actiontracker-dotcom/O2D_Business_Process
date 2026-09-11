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

function serializeMaterialRequest(row, orderCustomerMap) {
  const orderId = parseText(row['Order ID']);
  return {
    mrId: parseText(row['Material Request ID']),
    orderId,
    orderItemId: parseText(row['Order Item ID']),
    customerName: (orderCustomerMap && orderId) ? (orderCustomerMap.get(orderId) || '—') : '—',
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
    procurementType: parseText(row['Request Type']) || 'Purchase',
    __rowIndex: row.__rowIndex,
  };
}

export async function getMaterialRequests({ status } = {}) {
  const rows = await getRows(SHEET_NAMES.MATERIAL_REQUESTS);
  let list = rows.filter((r) => String(r['Material Request ID'] || '').trim() !== '');

  if (status) {
    const wanted = status.toLowerCase();
    list = list.filter((r) => parseText(r['Status']).toLowerCase() === wanted);
  }

  // Build order -> customerName lookup
  const orderCustomerMap = new Map();
  try {
    const { headerIndex: orderHeaderIndex, dataRows: orderDataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });
    for (const row of orderDataRows) {
      const rowObj = {};
      orderHeaderIndex.forEach(({ colIndex, original }) => {
        rowObj[original] = row[colIndex];
      });
      const oid = parseText(rowObj['Order ID']);
      const cname = parseText(rowObj['Customer Name']);
      if (oid && cname) orderCustomerMap.set(oid, cname);
    }
  } catch (_) { /* ignore — customer name will show as — */ }

  list.sort((a, b) => {
    const dateA = normalizeExcelDate(a['Request Date']) || '';
    const dateB = normalizeExcelDate(b['Request Date']) || '';
    return dateB.localeCompare(dateA);
  });

  return list.map((row) => serializeMaterialRequest(row, orderCustomerMap));
}

export async function getMaterialRequest(mrId) {
  const rows = await getRows(SHEET_NAMES.MATERIAL_REQUESTS);
  const row = rows.find((r) => parseText(r['Material Request ID']) === mrId);
  if (!row) return null;

  const orderId = parseText(row['Order ID']);
  let customerName = '—';
  if (orderId) {
    try {
      const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });
      for (const r of dataRows) {
        const rowObj = {};
        headerIndex.forEach(({ colIndex, original }) => {
          rowObj[original] = r[colIndex];
        });
        if (parseText(rowObj['Order ID']) === orderId) {
          customerName = parseText(rowObj['Customer Name']) || '—';
          break;
        }
      }
    } catch (_) { /* ignore */ }
  }

  return serializeMaterialRequest(row, new Map(orderId ? [[orderId, customerName]] : []));
}

export async function createMaterialRequest(orderId, orderItemId, user = 'System') {
  const today = todaySheetDate();

  const { headerRow: orderItemsHeaderRow, headerIndex: orderItemsHeaderIndex, dataRows: orderItemsDataRows } = 
    await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });

  let orderItem = null;
  for (let i = 0; i < orderItemsDataRows.length; i++) {
    const rowObj = {};
    orderItemsHeaderIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = orderItemsDataRows[i][colIndex];
    });
    if (parseText(rowObj['Order Item ID']) === orderItemId &&
      parseText(rowObj['Order ID']) === orderId) {
      orderItem = {
        orderItemId: parseText(rowObj['Order Item ID']),
        orderId: parseText(rowObj['Order ID']),
        partNo: parseText(rowObj['Part No']),
        description: parseText(rowObj['Description']),
        requiredQty: parseNumberOrZero(rowObj['Required Qty']),
        availableQty: parseNumberOrZero(rowObj['Available Qty']),
        shortQty: parseNumberOrZero(rowObj['Short Qty']),
      };
      break;
    }
  }

  if (!orderItem) {
    return { success: false, error: 'Order Item not found for this Order' };
  }

  if (orderItem.shortQty <= 0) {
    return { success: false, error: 'No material is required for this item (Short Qty = 0)' };
  }

  const { dataRows: existingMRRows, headerIndex: mrHeaderIndex } = await readSheet(SHEET_NAMES.MATERIAL_REQUESTS, { forceRefresh: true });
  let duplicateMRId = '';
  for (const rowArray of existingMRRows) {
    const rowObj = {};
    mrHeaderIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = rowArray[colIndex];
    });
    if (parseText(rowObj['Order ID']) === orderId && 
      parseText(rowObj['Order Item ID']) === orderItemId &&
      parseText(rowObj['Material Request ID']).trim() !== '' &&
      parseText(rowObj['Status']).toLowerCase() !== 'cancelled') {
      duplicateMRId = parseText(rowObj['Material Request ID']);
      break;
    }
  }

  if (duplicateMRId) {
    return { 
      success: false, 
      error: `Material Request already exists: ${duplicateMRId}`,
      existingMRId: duplicateMRId
    };
  }

  const mrId = await generateId(SHEET_NAMES.MATERIAL_REQUESTS);

  const mrRow = {
    'Material Request ID': mrId,
    'Order ID': orderId,
    'Order Item ID': orderItemId,
    'Part No': orderItem.partNo,
    'Description': orderItem.description,
    'Required Qty': orderItem.requiredQty,
    'Available Qty': orderItem.availableQty,
    'Short Qty': orderItem.shortQty,
    'Required By Date': '',
    'Request Date': today,
    'Requested By': user,
    'Department': '',
    'Request Type': '',
    'Priority': '',
    'Admin Status': '',
    'Admin Remark': '',
    'Approval Date': '',
    'Status': 'Pending',
  };

  await appendRows(SHEET_NAMES.MATERIAL_REQUESTS, [mrRow]);

  logActivity({
    type: 'Material Request Created',
    user,
    message: `Material Request ${mrId} created for Order ${orderId}, Part ${orderItem.partNo}, Short Qty ${orderItem.shortQty}`,
    meta: { entityType: 'Material Requests', department: 'Orders', entityId: mrId, orderId },
  });

  return { 
    success: true, 
    mrId, 
    shortQty: orderItem.shortQty,
    partNo: orderItem.partNo 
  };
}

export async function updateMaterialRequest(mrId, updates, user = 'System') {
  const today = todaySheetDate();

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.MATERIAL_REQUESTS, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Material Request ID']) === mrId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Status']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Material Request not found' };
  }

  const allowedFields = ['Required By Date', 'Admin Status', 'Admin Remark', 'Status'];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  await updateRow(SHEET_NAMES.MATERIAL_REQUESTS, rowIndex, safeUpdates);

  const newStatus = safeUpdates['Status'] || '';
  logActivity({
    type: 'Material Request Updated',
    user,
    message: `Material Request ${mrId} updated`,
    meta: {
      entityType: 'Material Requests',
      department: 'Orders',
      entityId: mrId,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
    },
  });

  return { success: true, mrId };
}
