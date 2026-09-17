import { appendRow, getRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';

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
 * Spreadsheet. This is append-only (the previous sheet rows are never touched).
 *
 * Logging is best-effort by design: a failure to write an audit row must never
 * take down the primary operation the user performed (login, update, import,
 * export). The error is logged server-side but not surfaced as a fake success —
 * the caller is simply informed there was no log entry.
 *
 * Returns the recorded entry, or null when the log write failed.
 */
export async function logActivity({ type, user = 'System', message, meta = {} }) {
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
  const rows = await getRows(SHEET_NAMES.ACTIVITY_LOG);
  const entries = rows
    .filter((r) => String(r['Activity ID'] || '').trim() !== '')
    .map(normalizeRowToEntry)
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  return entries.slice(0, limit);
}