/**
 * Persistent Google Sheets Email Queue & Idempotency Engine (`Notification_Log` tab)
 *
 * Replaces ephemeral `.data/email-queue.json` so queued notifications, retries,
 * error logs, and batch-aware idempotency survive Vercel serverless cold starts
 * and deployments.
 *
 * Uses the EXISTING `Notification_Log` schema (zero new sheet columns required):
 *   Notification ID | Order ID | Event Type | Previous Status | New Status |
 *   Department | Recipients | Email Subject | Email Body | Status |
 *   Attempt Count | Idempotency Key | Created At | Sent At | Last Error
 *
 * Delivery guarantee note:
 *   Best-effort optimistic lease claim + verification re-read prevents duplicate
 *   concurrent sends in normal operation. Because Google Sheets lacks row-level
 *   SQL locks and SMTP lacks 2-phase commit, a hard crash between SMTP 250 OK
 *   and updating the row to `Sent` could theoretically retry once (at-least-once).
 */

import { randomUUID } from 'node:crypto';
import { getRows, appendRow, updateRow, ensureSheetExists } from '../googleSheets/googleSheetsService.js';
import { SHEET_NAMES, TAB_SCHEMAS } from '../googleSheets/sheetConfig.js';
import { getMailConfig } from './emailConfig.js';

const SHEET = SHEET_NAMES.NOTIFICATION_LOG || 'Notification_Log';
const MAX_ATTEMPTS = 3;
const BASE_RETRY_DELAY_MS = 60_000; // 1 min -> 2 min -> 4 min
const DEFAULT_LEASE_MS = 120_000;

// In-process serialization lock to prevent overlapping claims within a single worker
let localQueueLock = Promise.resolve();
function runExclusive(fn) {
  const next = localQueueLock.then(fn, fn);
  localQueueLock = next.catch(() => {});
  return next;
}

const CLAIM_RE = /^CLAIM:([^:|]+):([^|]+)(?:\|(.*))?$/;
const NEXT_RE = /^NEXT:([^|]+)(?:\|ERR:(.*))?$/;

function parseMeta(raw) {
  const s = String(raw || '').trim();
  const claimMatch = s.match(CLAIM_RE);
  if (claimMatch) {
    return { kind: 'claim', workerId: claimMatch[1], claimedAt: claimMatch[2], detail: claimMatch[3] || '' };
  }
  const nextMatch = s.match(NEXT_RE);
  if (nextMatch) {
    return { kind: 'retry', nextAttemptAt: nextMatch[1], error: nextMatch[2] || '' };
  }
  return { kind: 'plain', error: s };
}

function formatClaim(workerId, iso, detail = '') {
  return `CLAIM:${workerId}:${iso}${detail ? `|${detail}` : ''}`;
}

function formatRetry(nextIso, errMsg = '') {
  const cleanErr = String(errMsg || '').replace(/[\r\n]+/g, ' ').slice(0, 400);
  return `NEXT:${nextIso}|ERR:${cleanErr}`;
}

function normalizeKey(key) {
  return String(key || '').trim().toUpperCase();
}

function createSheetStorage() {
  return {
    async ensure() {
      await ensureSheetExists(SHEET, TAB_SCHEMAS[SHEET]);
    },
    async listRows() {
      await ensureSheetExists(SHEET, TAB_SCHEMAS[SHEET]);
      return await getRows(SHEET, { forceRefresh: true });
    },
    async append(row) {
      await ensureSheetExists(SHEET, TAB_SCHEMAS[SHEET]);
      return await appendRow(SHEET, row);
    },
    async update(row, values) {
      return await updateRow(SHEET, row.__rowIndex, values, {
        expectedIdColumn: 'Notification ID',
        expectedId: row['Notification ID'],
      });
    },
  };
}

let defaultStorage = null;
function getStorage(custom) {
  if (custom) return custom;
  if (!defaultStorage) defaultStorage = createSheetStorage();
  return defaultStorage;
}

/** Checks whether an idempotency key already has a non-failed record in Notification_Log. */
export async function isJobAlreadyProcessed(idempotencyKey, { storage } = {}) {
  if (!idempotencyKey) return false;
  const clean = normalizeKey(idempotencyKey);
  try {
    const rows = await getStorage(storage).listRows();
    return rows.some((r) => {
      const key = normalizeKey(r['Idempotency Key']);
      const st = String(r['Status'] || '').trim();
      return key === clean && ['Pending', 'Processing', 'Sent', 'Skipped'].includes(st);
    });
  } catch (err) {
    console.warn('[emailQueue] Idempotency lookup failed:', err.message);
    return false;
  }
}

/** Records a completed (`Sent`) or intentionally skipped (`Skipped`) notification row. */
export async function recordNotificationOutcome({
  id,
  event,
  orderId,
  previousStage = '',
  newStage = '',
  department = '',
  recipients = [],
  subject = '',
  body = '',
  status = 'Sent',
  attempts = 1,
  error = '',
  storage,
}) {
  return runExclusive(async () => {
    const store = getStorage(storage);
    const clean = normalizeKey(id);
    const now = new Date().toISOString();
    try {
      const rows = await store.listRows();
      const existing = rows.find((r) => normalizeKey(r['Idempotency Key']) === clean);
      if (existing) {
        await store.update(existing, {
          'Status': status,
          'Attempt Count': String(attempts),
          'Sent At': status === 'Sent' ? now : (existing['Sent At'] || ''),
          'Last Error': String(error || '').slice(0, 450),
        });
        return { ...existing, 'Status': status, 'Sent At': status === 'Sent' ? now : existing['Sent At'] };
      }

      const notifId = `NTF-${randomUUID()}`;
      const row = {
        'Notification ID': notifId,
        'Order ID': String(orderId || ''),
        'Event Type': String(event || ''),
        'Previous Status': String(previousStage || ''),
        'New Status': String(newStage || ''),
        'Department': String(department || ''),
        'Recipients': Array.isArray(recipients) ? recipients.join(', ') : String(recipients || ''),
        'Email Subject': String(subject || ''),
        'Email Body': String(body || '').slice(0, 45_000),
        'Status': status,
        'Attempt Count': String(attempts),
        'Idempotency Key': String(id || ''),
        'Created At': now,
        'Sent At': status === 'Sent' ? now : '',
        'Last Error': String(error || '').slice(0, 450),
      };
      await store.append(row);
      return row;
    } catch (err) {
      console.error('[emailQueue] Failed to record notification outcome:', err.message);
      return null;
    }
  });
}

/** Backward-compatible wrapper used by existing callers. */
export async function recordCompletedJob({ id, event, orderId, previousStage = '', newStage = '', department = '', recipients, subject, html, text, storage }) {
  return recordNotificationOutcome({
    id,
    event,
    orderId,
    previousStage,
    newStage,
    department,
    recipients,
    subject,
    body: html || text || '',
    status: 'Sent',
    attempts: 1,
    storage,
  });
}

/**
 * Enqueues a Pending email job persistently in `Notification_Log` with batch-aware
 * idempotency. Preserves historical records and prevents duplicate active entries.
 */
export async function enqueueEmailJob({
  id,
  event,
  orderId,
  previousStage = '',
  newStage = '',
  department = '',
  recipients = [],
  subject = '',
  html = '',
  text = '',
  error = '',
  storage,
  initialAttempts = 0,
  retryNow = false,
}) {
  return runExclusive(async () => {
    const store = getStorage(storage);
    const clean = normalizeKey(id);
    const now = new Date();
    const nowIso = now.toISOString();

    try {
      const rows = await store.listRows();
      const existing = rows.find((r) => {
        const key = normalizeKey(r['Idempotency Key']);
        const st = String(r['Status'] || '').trim();
        return key === clean && ['Pending', 'Processing', 'Sent', 'Skipped'].includes(st);
      });
      if (existing) {
        return { job: existing, duplicate: true };
      }

      const notifId = `NTF-${randomUUID()}`;
      const nextIso = retryNow
        ? nowIso
        : new Date(now.getTime() + BASE_RETRY_DELAY_MS).toISOString();
      const lastError = error ? formatRetry(nextIso, error) : '';

      const row = {
        'Notification ID': notifId,
        'Order ID': String(orderId || ''),
        'Event Type': String(event || ''),
        'Previous Status': String(previousStage || ''),
        'New Status': String(newStage || ''),
        'Department': String(department || ''),
        'Recipients': Array.isArray(recipients) ? recipients.join(', ') : String(recipients || ''),
        'Email Subject': String(subject || ''),
        'Email Body': String(html || text || '').slice(0, 45_000),
        'Status': 'Pending',
        'Attempt Count': String(initialAttempts),
        'Idempotency Key': String(id || ''),
        'Created At': nowIso,
        'Sent At': '',
        'Last Error': lastError,
      };
      await store.append(row);
      return { job: row, duplicate: false };
    } catch (err) {
      console.error('[emailQueue] Error enqueuing email job:', err.message);
      return { job: null, duplicate: false, error: err.message };
    }
  });
}

/**
 * Determines whether a queued row is eligible to be claimed right now.
 * Recovers rows stuck in `Processing` beyond `leaseMs`.
 */
export function isQueueRowClaimable(row, { nowMs = Date.now(), leaseMs = DEFAULT_LEASE_MS, maxAttempts = MAX_ATTEMPTS } = {}) {
  const status = String(row?.['Status'] || '').trim();
  const attempts = Number.parseInt(row?.['Attempt Count'] || '0', 10) || 0;
  if (attempts >= maxAttempts) return false;

  if (status === 'Pending') {
    const meta = parseMeta(row['Last Error']);
    if (meta.kind === 'retry') {
      const nextMs = Date.parse(meta.nextAttemptAt);
      if (Number.isFinite(nextMs) && nextMs > nowMs) return false;
    }
    return true;
  }

  if (status === 'Processing') {
    const meta = parseMeta(row['Last Error']);
    if (meta.kind === 'claim') {
      const claimedMs = Date.parse(meta.claimedAt);
      if (Number.isFinite(claimedMs) && nowMs - claimedMs >= leaseMs) {
        return true; // Lease expired -> recover interrupted processing
      }
      return false;
    }
    const createdMs = Date.parse(row['Created At']);
    return Number.isFinite(createdMs) && nowMs - createdMs >= leaseMs;
  }

  return false;
}

/**
 * Cron / Background Processor for Pending & stale Processing rows in `Notification_Log`.
 * Secure fail-closed authentication via `CRON_SECRET`.
 */
export async function processPendingEmailQueue({
  cronSecret,
  storage,
  sender,
  now = new Date(),
  leaseMs,
  maxAttempts = MAX_ATTEMPTS,
} = {}) {
  const configuredSecret = process.env.CRON_SECRET;
  if (!configuredSecret || cronSecret !== configuredSecret) {
    throw new Error('Unauthorized: Invalid or missing Cron Secret token.');
  }

  const effectiveLeaseMs = leaseMs ?? getMailConfig().queueLeaseMs ?? DEFAULT_LEASE_MS;
  const workerId = `W-${randomUUID().slice(0, 8)}`;

  return runExclusive(async () => {
    const store = getStorage(storage);
    const nowMs = now instanceof Date ? now.getTime() : Date.now();
    const rows = await store.listRows();
    const candidates = rows.filter((r) => isQueueRowClaimable(r, { nowMs, leaseMs: effectiveLeaseMs, maxAttempts }));

    if (candidates.length === 0) {
      return { success: true, processed: 0, sent: 0, failed: 0, retried: 0, skipped: 0 };
    }

    const sendFn = sender || (async (payload) => {
      const { sendDirectEmail } = await import('./emailService.js');
      return sendDirectEmail(payload);
    });

    let processed = 0;
    let sent = 0;
    let failed = 0;
    let retried = 0;
    let skipped = 0;

    for (const row of candidates) {
      const notifId = String(row['Notification ID'] || '').trim();
      const prevAttempts = Number.parseInt(row['Attempt Count'] || '0', 10) || 0;
      const nextAttempt = prevAttempts + 1;
      const claimIso = new Date(nowMs).toISOString();
      const claimToken = formatClaim(workerId, claimIso);

      // Step 1: Claim row as Processing
      await store.update(row, {
        'Status': 'Processing',
        'Attempt Count': String(nextAttempt),
        'Last Error': claimToken,
      });

      // Step 2: Verification re-read (best-effort optimistic lock across serverless instances)
      const refreshedRows = await store.listRows();
      const current = refreshedRows.find((r) => String(r['Notification ID'] || '').trim() === notifId);
      if (!current || String(current['Status'] || '').trim() !== 'Processing' || String(current['Last Error'] || '').trim() !== claimToken) {
        skipped += 1;
        continue;
      }

      processed += 1;
      const recipients = String(current['Recipients'] || '')
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean);

      if (recipients.length === 0) {
        await store.update(current, {
          'Status': 'Skipped',
          'Last Error': 'No eligible recipients on queued record.',
        });
        skipped += 1;
        continue;
      }

      try {
        const res = await sendFn({
          recipients,
          subject: String(current['Email Subject'] || ''),
          html: String(current['Email Body'] || ''),
          text: String(current['Email Subject'] || ''),
        });

        if (res?.success) {
          await store.update(current, {
            'Status': 'Sent',
            'Sent At': new Date().toISOString(),
            'Last Error': '',
          });
          sent += 1;
        } else {
          const errMsg = res?.error || 'SMTP send failed';
          if (nextAttempt >= maxAttempts) {
            await store.update(current, {
              'Status': 'Failed',
              'Last Error': String(errMsg).slice(0, 450),
            });
            failed += 1;
          } else {
            const delayMs = BASE_RETRY_DELAY_MS * (2 ** (nextAttempt - 1));
            const nextIso = new Date(Date.now() + delayMs).toISOString();
            await store.update(current, {
              'Status': 'Pending',
              'Last Error': formatRetry(nextIso, errMsg),
            });
            retried += 1;
          }
        }
      } catch (err) {
        const errMsg = err?.message || 'Unexpected send error';
        if (nextAttempt >= maxAttempts) {
          await store.update(current, {
            'Status': 'Failed',
            'Last Error': String(errMsg).slice(0, 450),
          });
          failed += 1;
        } else {
          const delayMs = BASE_RETRY_DELAY_MS * (2 ** (nextAttempt - 1));
          const nextIso = new Date(Date.now() + delayMs).toISOString();
          await store.update(current, {
            'Status': 'Pending',
            'Last Error': formatRetry(nextIso, errMsg),
          });
          retried += 1;
        }
      }
    }

    return { success: true, processed, sent, failed, retried, skipped };
  });
}

/** Read-only queue summary helper for admin monitoring / tests. */
export async function getQueueEntries({ storage } = {}) {
  return getStorage(storage).listRows();
}
