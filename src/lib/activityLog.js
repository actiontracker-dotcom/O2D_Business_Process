import { appendRow, getRows, readSheet, replaceSheetGrid } from './googleSheets/googleSheetsService.js';
import { SHEET_NAMES, TAB_SCHEMAS } from './googleSheets/sheetConfig.js';
import { generateId } from './ids.js';

const ACTIVITY_LOG_ENABLED = process.env.ENABLE_ACTIVITY_LOG === 'true';

function normalizeRowToEntry(row) {
  return {
    id: row['Activity ID'] || '',
    type: row['Action'] || '',
    user: row['Performed By'] || '',
    message: row['Remark'] || '',
    timestamp: row['Timestamp'] || '',
    meta: {
      entityType: row['Entity Type'] || '',
      entityId: row['Entity ID'] || '',
      orderId: row['Order ID'] || '',
      oldStatus: row['Old Status'] || '',
      newStatus: row['New Status'] || '',
      department: row['Department'] || '',
    },
  };
}

/**
 * Records an activity entry into the "Activity_Log" tab of the Google
 * Spreadsheet. Disabled by default so routine operations do not grow the
 * spreadsheet; set ENABLE_ACTIVITY_LOG=true to re-enable.
 */
export async function logActivity({ type, user = 'System', message, meta = {} }) {
  if (!ACTIVITY_LOG_ENABLED) {
    return null;
  }

  try {
    const id = await generateId(SHEET_NAMES.ACTIVITY_LOG);
    const timestamp = new Date().toISOString();
    const row = {
      'Activity ID': id,
      'Entity Type': meta.entityType || '',
      'Entity ID': meta.entityId || '',
      'Order ID': meta.orderId || '',
      'Action': type,
      'Old Status': meta.oldStatus || '',
      'New Status': meta.newStatus || '',
      'Performed By': user,
      'Department': meta.department || '',
      'Timestamp': timestamp,
      'Remark': message || '',
    };

    await appendRow(SHEET_NAMES.ACTIVITY_LOG, row);
    return normalizeRowToEntry(row);
  } catch (err) {
    console.error('[activityLog] Failed to append activity entry:', err);
    return null;
  }
}

export async function getActivityLog({ limit = 100 } = {}) {
  try {
    const rows = await getRows(SHEET_NAMES.ACTIVITY_LOG);
    const entries = rows
      .filter((r) => String(r['Activity ID'] || '').trim() !== '')
      .map(normalizeRowToEntry)
      .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
    return entries.slice(0, limit);
  } catch (err) {
    if (err?.code === 'EMPTY_SHEET') return [];
    throw err;
  }
}

/**
 * Removes all data rows from the "Activity_Log" tab while preserving the
 * header row so reads continue working cleanly.
 */
export async function clearActivityLog() {
  let headerRow = TAB_SCHEMAS[SHEET_NAMES.ACTIVITY_LOG];
  let clearedRows = 0;

  try {
    const sheet = await readSheet(SHEET_NAMES.ACTIVITY_LOG, { forceRefresh: true });
    if (Array.isArray(sheet.headerRow) && sheet.headerRow.length > 0) {
      headerRow = sheet.headerRow;
    }
    clearedRows = sheet.dataRows.length;
  } catch (err) {
    if (err?.code !== 'EMPTY_SHEET') {
      throw err;
    }
  }

  await replaceSheetGrid(SHEET_NAMES.ACTIVITY_LOG, [headerRow]);
  return {
    clearedRows,
    sheetName: SHEET_NAMES.ACTIVITY_LOG,
  };
}

/**
 * Returns the Activity_Log entries recorded for a single Order, oldest first.
 * Used by the Order Tracking timeline to recover real event timestamps (e.g.
 * stock checks, lifecycle moves) that are not stored in a dedicated column on
 * the Orders / Order_Items rows. Best-effort by design: an empty array simply
 * means "no recorded history" — callers must never invent dates from it.
 */
export async function getOrderActivity(orderId) {
  const wanted = String(orderId || '').trim();
  if (!wanted) return [];
  try {
    const rows = await getRows(SHEET_NAMES.ACTIVITY_LOG);
    return rows
      .filter((r) => String(r['Activity ID'] || '').trim() !== '')
      .filter((r) => String(r['Order ID'] || '').trim() === wanted)
      .map(normalizeRowToEntry)
      .sort((a, b) => {
        if (a.timestamp < b.timestamp) return -1;
        if (a.timestamp > b.timestamp) return 1;
        return 0;
      });
  } catch (err) {
    if (err?.code === 'EMPTY_SHEET') return [];
    throw err;
  }
}
