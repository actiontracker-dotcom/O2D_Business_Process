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

function serializeOemOrder(row) {
  return {
    oemOrderId: parseText(row['OEM Order ID']),
    orderId: parseText(row['Order ID']),
    orderItemId: parseText(row['Order Item ID']),
    materialRequestId: parseText(row['Material Request ID']),
    oemName: parseText(row['OEM Name']),
    partNo: parseText(row['Part No']),
    requiredQty: parseNumber(row['Required Qty']),
    oemRate: parseNumber(row['OEM Rate']),
    oemOrderDate: normalizeExcelDate(row['OEM Order Date']) || parseText(row['OEM Order Date']) || '',
    expectedDate: normalizeExcelDate(row['Expected Date']) || parseText(row['Expected Date']) || '',
    oemOrderNumber: parseText(row['OEM Order Number']),
    oemStatus: parseText(row['OEM Status']) || 'Draft',
    oemInvoiceNo: parseText(row['OEM Invoice No']),
    oemInvoiceDate: normalizeExcelDate(row['OEM Invoice Date']) || parseText(row['OEM Invoice Date']) || '',
    materialReceivedDate: normalizeExcelDate(row['Material Received Date']) || parseText(row['Material Received Date']) || '',
    remark: parseText(row['Remark']),
    createdDate: normalizeExcelDate(row['Created Date']) || parseText(row['Created Date']) || '',
    updatedDate: normalizeExcelDate(row['Updated Date']) || parseText(row['Updated Date']) || '',
    __rowIndex: row.__rowIndex,
  };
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

export async function getOemOrders({ status } = {}) {
  const rows = await getRows(SHEET_NAMES.OEM_ORDERS);
  let list = rows.filter((r) => String(r['OEM Order ID'] || '').trim() !== '');

  if (status) {
    const wanted = status.toLowerCase();
    list = list.filter((r) => parseText(r['OEM Status']).toLowerCase() === wanted);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['OEM Order Date'] || a['Created Date'] || '');
    const dateB = parseText(b['OEM Order Date'] || b['Created Date'] || '');
    return dateB.localeCompare(dateA);
  });

  return list.map(serializeOemOrder);
}

export async function getOemOrder(oemOrderId) {
  const rows = await getRows(SHEET_NAMES.OEM_ORDERS);
  const row = rows.find((r) => parseText(r['OEM Order ID']) === oemOrderId);
  return row ? serializeOemOrder(row) : null;
}

export async function createOemOrder(materialRequestId, user = 'System') {
  const today = todaySheetDate();
  const todayISO = todayISODate();

  const mrRows = await getRows(SHEET_NAMES.MATERIAL_REQUESTS);
  const mrRow = mrRows.find((r) => parseText(r['Material Request ID']) === materialRequestId);

  if (!mrRow) {
    return { success: false, error: 'Material Request not found' };
  }

  const mr = serializeMaterialRequest(mrRow);

  if (mr.status.toLowerCase() === 'cancelled') {
    return { success: false, error: 'Cannot create OEM Order for cancelled Material Request' };
  }

  if (mr.procurementType.toLowerCase() !== 'oem') {
    return { success: false, error: 'Material Request is not for OEM procurement' };
  }

  if (mr.shortQty <= 0) {
    return { success: false, error: 'Short Qty is zero or negative' };
  }

  const existingOemOrders = await getRows(SHEET_NAMES.OEM_ORDERS);
  const duplicateOem = existingOemOrders.find((row) =>
    parseText(row['Order ID']) === mr.orderId &&
    parseText(row['Order Item ID']) === mr.orderItemId &&
    parseText(row['OEM Status']).toLowerCase() !== 'cancelled'
  );

  if (duplicateOem) {
    return {
      success: false,
      error: `OEM Order already exists for this Material Request: ${parseText(duplicateOem['OEM Order Number'])}`,
      existingOemOrderId: parseText(duplicateOem['OEM Order ID']),
      existingOemOrderNumber: parseText(duplicateOem['OEM Order Number']),
    };
  }

  const oemOrderId = await generateId(SHEET_NAMES.OEM_ORDERS);
  const oemOrderNumber = `OEM-${todayISO.replace(/-/g, '')}-${oemOrderId.split('-').pop()}`;

  const oemRow = {
    'OEM Order ID': oemOrderId,
    'Order ID': mr.orderId,
    'Order Item ID': mr.orderItemId,
    'OEM Name': '',
    'Part No': mr.partNo,
    'Required Qty': mr.shortQty,
    'OEM Rate': 0,
    'OEM Order Date': today,
    'Expected Date': mr.expectedDate,
    'OEM Order Number': oemOrderNumber,
    'OEM Status': 'Draft',
    'OEM Invoice No': '',
    'OEM Invoice Date': '',
    'Material Received Date': '',
    'Remark': '',
  };

  await appendRows(SHEET_NAMES.OEM_ORDERS, [oemRow]);

  logActivity({
    type: 'OEM Order Created',
    user,
    message: `OEM Order ${oemOrderNumber} created from Material Request ${materialRequestId}, Part ${mr.partNo}, Qty ${mr.shortQty}`,
    meta: { entityType: 'OEM Orders', department: 'Purchase', entityId: oemOrderId, materialRequestId },
  });

  return {
    success: true,
    oemOrderId,
    oemOrderNumber,
    materialRequestId,
    requiredQty: mr.shortQty,
    partNo: mr.partNo,
  };
}

export async function updateOemOrder(oemOrderId, updates, user = 'System') {
  const today = todaySheetDate();

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.OEM_ORDERS, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['OEM Order ID']) === oemOrderId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['OEM Status']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'OEM Order not found' };
  }

  const allowedFields = [
    'OEM Name', 'Required Qty', 'OEM Rate', 'OEM Order Date', 'Expected Date',
    'OEM Order Number', 'OEM Status', 'OEM Invoice No', 'OEM Invoice Date',
    'Material Received Date', 'Remark',
  ];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  await updateRow(SHEET_NAMES.OEM_ORDERS, rowIndex, safeUpdates);

  const newStatus = safeUpdates['OEM Status'] || '';
  logActivity({
    type: 'OEM Order Updated',
    user,
    message: `OEM Order ${oemOrderId} updated`,
    meta: {
      entityType: 'OEM Orders',
      department: 'Purchase',
      entityId: oemOrderId,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
    },
  });

  return { success: true, oemOrderId };
}
