import { readSheet, getRows, appendRow, updateRow } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseText } from '@/lib/googleSheets/sheetHelpers';

/**
 * Finds a customer by GST NO (case-insensitive, trimmed).
 * Returns the row object if found, or null.
 */
export async function findCustomerByGST(gstNo) {
  if (!gstNo) return null;
  const needle = String(gstNo).trim().toUpperCase();
  if (!needle) return null;

  const rows = await getRows(SHEET_NAMES.CUSTOMERS);
  return (
    rows.find((r) => {
      const val = String(r['GST NO'] || '').trim().toUpperCase();
      return val !== '' && val === needle;
    }) || null
  );
}

/**
 * Finds a customer by Customer ID.
 */
export async function findCustomerById(customerId) {
  if (!customerId) return null;
  const needle = String(customerId).trim();
  const rows = await getRows(SHEET_NAMES.CUSTOMERS);
  return (
    rows.find((r) => String(r['Customer ID'] || '').trim() === needle && needle !== '') ||
    null
  );
}

/**
 * Creates-or-matches a customer from Quotation Software payload.
 * Lookup key: GST NO (primary). Falls back to name + address combo.
 * Returns { customerId, isNew, customerName }.
 */
export async function upsertCustomer({ customerName, gstNo, address, stateName, stateCode, contactPerson, contactNumber, email, division, existingCustomerIds }) {
  // 1. Try GST NO match
  const matched = gstNo ? await findCustomerByGST(gstNo) : null;
  if (matched) {
    return {
      customerId: parseText(matched['Customer ID']),
      isNew: false,
      customerName: parseText(matched['Customer Name']),
    };
  }

  // 2. Create new customer
  const customerId = await generateId(SHEET_NAMES.CUSTOMERS, existingCustomerIds);
  const timestamp = new Date().toISOString();

  await appendRow(SHEET_NAMES.CUSTOMERS, {
    'Timestamp': timestamp,
    'Customer Name': customerName || '',
    'Full Address with GST': address || '',
    'GST NO': gstNo || '',
    'State Name': stateName || '',
    'State Code': stateCode || '',
    'Contact Person': contactPerson || '',
    'Contact Number': contactNumber || '',
    'Email Id To': email || '',
    'Division': division || '',
    'Order Status': 'Won',
    'Customer ID': customerId,
  });

  return { customerId, isNew: true, customerName: customerName || '' };
}
