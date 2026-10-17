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
}
