import { readSheet, getRows, appendRows, updateRow, ensureSheetExists } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText } from '@/lib/googleSheets/sheetHelpers';

function serializeInvoiceItem(row) {
  return {
    invoiceItemId: parseText(row['Invoice Item ID']),
    invoiceId: parseText(row['Invoice ID']),
    partNo: parseText(row['Part No']),
    description: parseText(row['Description']),
    hsnCode: parseText(row['HSN Code']),
    uom: parseText(row['UOM']),
    quantity: parseNumber(row['Quantity']) || 0,
    unitPrice: parseNumber(row['Unit Price']) || 0,
    discount: parseNumber(row['Discount']) || 0,
    gstRate: parseNumber(row['GST Rate']) || 0,
    basicAmount: parseNumber(row['Basic Amount']) || 0,
    gstAmount: parseNumber(row['GST Amount']) || 0,
    totalAmount: parseNumber(row['Total Amount']) || 0,
    source: parseText(row['Source']) || 'Manual',
    __rowIndex: row.__rowIndex,
  };
}

export function calculateItemAmounts(qty, unitPrice, discount, gstRate) {
  const basicAmount = qty * unitPrice - discount;
  const gstAmount = basicAmount * (gstRate / 100);
  const totalAmount = basicAmount + gstAmount;
  return { basicAmount, gstAmount, totalAmount };
}

export async function getInvoiceItems(invoiceId) {
  let headerRow, headerIndex, dataRows;
  try {
    ({ headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.INVOICE_ITEMS, { forceRefresh: true }));
  } catch {
    return [];
  }
  const results = [];
  dataRows.forEach((rowArray, idx) => {
    const obj = { __rowIndex: idx };
    headerIndex.forEach(({ colIndex, original }) => {
      const cell = rowArray[colIndex];
      if (cell === undefined || cell === null || cell === '') return;
      if (obj[original] === undefined || String(obj[original]).trim() === '') {
        obj[original] = cell;
      }
    });
    if (parseText(obj['Invoice ID']) === invoiceId) {
      results.push(serializeInvoiceItem(obj));
    }
  });
  return results;
}

export async function addInvoiceItem(invoiceId, itemData, user = 'System') {
  if (/^(FI|FL|FP|FD|FV)-/.test(String(invoiceId))) throw new Error('Use the order fulfillment controls for this record.');
  if (/^(AI|AL|AP)-/i.test(String(invoiceId).trim())) throw new Error('Managed by Accounts. Use the Accounts workflow.');
  const existingIds = [];
  try {
    const rows = await getRows(SHEET_NAMES.INVOICE_ITEMS);
    existingIds.push(...rows.map((r) => parseText(r['Invoice Item ID'])).filter(Boolean));
  } catch { /* empty sheet */ }

  const itemId = await generateId(SHEET_NAMES.INVOICE_ITEMS, existingIds);
  const qty = parseNumberOrZero(itemData.quantity);
  const unitPrice = parseNumberOrZero(itemData.unitPrice);
  const discount = parseNumberOrZero(itemData.discount);
  const gstRate = parseNumberOrZero(itemData.gstRate);
  const { basicAmount, gstAmount, totalAmount } = calculateItemAmounts(qty, unitPrice, discount, gstRate);

  await ensureSheetExists(SHEET_NAMES.INVOICE_ITEMS, [
    'Invoice Item ID', 'Invoice ID', 'Part No', 'Description', 'HSN Code', 'UOM',
    'Quantity', 'Unit Price', 'Discount', 'GST Rate',
    'Basic Amount', 'GST Amount', 'Total Amount', 'Source',
  ]);

  await appendRows(SHEET_NAMES.INVOICE_ITEMS, [{
    'Invoice Item ID': itemId,
    'Invoice ID': invoiceId,
    'Part No': itemData.partNo || '',
    'Description': itemData.description || '',
    'HSN Code': itemData.hsnCode || '',
    'UOM': itemData.uom || '',
    'Quantity': qty,
    'Unit Price': unitPrice,
    'Discount': discount,
    'GST Rate': gstRate,
    'Basic Amount': basicAmount,
    'GST Amount': gstAmount,
    'Total Amount': totalAmount,
    'Source': itemData.source || 'Manual',
  }]);

  return { invoiceItemId: itemId, basicAmount, gstAmount, totalAmount };
}

export async function updateInvoiceItem(invoiceItemId, updates, user = 'System') {
  if (/^(FI|FL|FP|FD|FV)-/.test(String(invoiceItemId))) throw new Error('Use the order fulfillment controls for this record.');
  if (/^(AI|AL|AP)-/i.test(String(invoiceItemId).trim())) throw new Error('Managed by Accounts. Use the Accounts workflow.');
  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.INVOICE_ITEMS, { forceRefresh: true });

  let rowIndex = -1;
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Invoice Item ID']) === invoiceItemId) {
      rowIndex = i;
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Invoice item not found' };
  }

  const allowedFields = [
    'Part No', 'Description', 'HSN Code', 'UOM', 'Quantity', 'Unit Price',
    'Discount', 'GST Rate', 'Basic Amount', 'GST Amount', 'Total Amount', 'Source',
  ];

  const safeUpdates = {};
  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      safeUpdates[field] = updates[field];
    }
  }

  // Auto-recalculate amounts if quantity/price/discount/gst changed
  if (safeUpdates.Quantity !== undefined || safeUpdates['Unit Price'] !== undefined ||
      safeUpdates.Discount !== undefined || safeUpdates['GST Rate'] !== undefined) {
    const qty = parseNumberOrZero(safeUpdates.Quantity ?? dataRows[rowIndex][headerIndex.find(h => h.baseNormalized === 'quantity')?.colIndex]);
    const unitPrice = parseNumberOrZero(safeUpdates['Unit Price'] ?? dataRows[rowIndex][headerIndex.find(h => h.baseNormalized === 'unit price')?.colIndex]);
    const discount = parseNumberOrZero(safeUpdates.Discount ?? dataRows[rowIndex][headerIndex.find(h => h.baseNormalized === 'discount')?.colIndex]);
    const gstRate = parseNumberOrZero(safeUpdates['GST Rate'] ?? dataRows[rowIndex][headerIndex.find(h => h.baseNormalized === 'gst rate')?.colIndex]);
    const { basicAmount, gstAmount, totalAmount } = calculateItemAmounts(qty, unitPrice, discount, gstRate);
    safeUpdates['Basic Amount'] = basicAmount;
    safeUpdates['GST Amount'] = gstAmount;
    safeUpdates['Total Amount'] = totalAmount;
  }

  if (Object.keys(safeUpdates).length === 0) {
    return { success: true, invoiceItemId };
  }

  await updateRow(SHEET_NAMES.INVOICE_ITEMS, rowIndex, safeUpdates);
  return { success: true, invoiceItemId };
}

export async function deleteInvoiceItem(invoiceItemId) {
  if (/^(FI|FL|FP|FD|FV)-/.test(String(invoiceItemId))) throw new Error('Use the order fulfillment controls for this record.');
  if (/^(AI|AL|AP)-/i.test(String(invoiceItemId).trim())) throw new Error('Managed by Accounts. Use the Accounts workflow.');
  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.INVOICE_ITEMS, { forceRefresh: true });

  let rowIndex = -1;
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Invoice Item ID']) === invoiceItemId) {
      rowIndex = i;
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Invoice item not found' };
  }

  // Clear all cells in the row to effectively delete it
  const blankRow = {};
  headerIndex.forEach(({ original }) => {
    blankRow[original] = '';
  });
  await updateRow(SHEET_NAMES.INVOICE_ITEMS, rowIndex, blankRow);
  return { success: true };
}

export async function deleteAllInvoiceItems(invoiceId) {
  if (/^(FI|FL|FP|FD|FV)-/.test(String(invoiceId))) throw new Error('Use the order fulfillment controls for this record.');
  const items = await getInvoiceItems(invoiceId);
  for (const item of items) {
    await deleteInvoiceItem(item.invoiceItemId);
  }
  return { deleted: items.length };
}
