import { readSheet, getRows, appendRows, updateRow } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function serializeDelivery(row) {
  return {
    deliveryId: parseText(row['Delivery ID']),
    orderId: parseText(row['Order ID']),
    dispatchId: parseText(row['Dispatch ID']),
    customerId: parseText(row['Customer ID']),
    deliveryDate: normalizeExcelDate(row['Delivery Date']) || parseText(row['Delivery Date']) || '',
    receivedBy: parseText(row['Received By']),
    receiverContact: parseText(row['Receiver Contact']),
    podNumber: parseText(row['POD Number']),
    podFile: parseText(row['POD File']),
    deliveryStatus: parseText(row['Delivery Status']) || 'Pending',
    deliveryRemark: parseText(row['Delivery Remark']),
    verifiedBy: parseText(row['Verified By']),
    verificationDate: normalizeExcelDate(row['Verification Date']) || parseText(row['Verification Date']) || '',
    __rowIndex: row.__rowIndex,
  };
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
  const rows = await getRows(SHEET_NAMES.DELIVERY);
  let list = rows.filter((r) => String(r['Delivery ID'] || '').trim() !== '');

  if (status) {
    const wanted = status.toLowerCase();
    list = list.filter((r) => parseText(r['Delivery Status']).toLowerCase() === wanted);
  }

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

  return list.map(serializeDelivery);
}

export async function getDelivery(deliveryId) {
  const rows = await getRows(SHEET_NAMES.DELIVERY);
  const row = rows.find((r) => parseText(r['Delivery ID']) === deliveryId);
  return row ? serializeDelivery(row) : null;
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

  if (dispatch.dispatchStatus.toLowerCase() === 'completed') {
    errors.push('Dispatch is already completed');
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

  const newStatus = safeUpdates['Delivery Status'] || '';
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

  return { success: true, deliveryId };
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
