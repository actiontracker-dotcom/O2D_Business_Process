import { ID_COLUMNS, ID_PREFIXES, SHEET_NAMES } from './googleSheets/sheetConfig.js';
import { getRows } from './googleSheets/googleSheetsService.js';
import { randomUUID } from 'node:crypto';

/**
 * Generates a stable, human-readable unique ID in the project's convention:
 *   ORD-20260905-0001
 *   ITEM-20260905-0001
 *   MR-20260905-0001
 *   PO-20260905-0001
 *   INV-20260905-0001
 *
 * The sequence is derived from the existing maximum suffix in the sheet so IDs
 * never collide and never rely on an array index. The date portion makes the
 * ID self-describing; an optional `existingIds` array can be passed to avoid
 * an extra sheet read.
 *
 * @param {keyof typeof SHEET_NAMES|string} sheetName target tab
 * @param {string[]} [existingIds] known ID values on that tab
 */
export async function generateId(sheetName, existingIds) {
  const prefix = ID_PREFIXES[sheetName];
  if (!prefix) {
    throw new Error(`No ID prefix is configured for tab "${sheetName}". Its IDs are managed by the sheet itself.`);
  }

  // Order items can be created by quotation sync, imports, and manual edits in
  // separate workers. A read-max-write sequence can issue the same ID twice.
  // Keep the familiar prefix/date while making new line IDs independent of
  // concurrent sheet reads; existing numeric IDs remain valid.
  if (sheetName === SHEET_NAMES.ORDER_ITEMS) {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `${prefix}-${today}-${randomUUID()}`;
  }

  let ids = existingIds;
  if (!ids) {
    const rows = await getRows(sheetName);
    const idColumn = ID_COLUMNS[sheetName];
    if (idColumn) {
      ids = rows.map((r) => (r[idColumn] !== undefined ? String(r[idColumn]) : '')).filter(Boolean);
    } else {
      const headerName = Object.keys(rows[0] || {}).find((k) => k.toLowerCase().includes('id')) || '';
      ids = rows.map((r) => (r[headerName] !== undefined ? String(r[headerName]) : '')).filter(Boolean);
    }
  }

  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const pattern = new RegExp(`^${prefix}-\\d{8}-(\\d{4})$`);
  let maxSeq = 0;
  (ids || []).forEach((id) => {
    const m = String(id).match(pattern);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
  });

  return `${prefix}-${today}-${String(maxSeq + 1).padStart(4, '0')}`;
}
