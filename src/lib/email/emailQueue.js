/**
 * Durable File-backed Email Queue Engine
 * Stores pending/failed email jobs in '.data/email-queue.json' for cron retries
 * without requiring Google Sheets or external paid queue databases.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { getMailConfig } from './emailConfig';

const QUEUE_DIR = path.join(process.cwd(), '.data');
const QUEUE_FILE = path.join(QUEUE_DIR, 'email-queue.json');
const MAX_ATTEMPTS = 3;

/** Ensures the .data directory and queue JSON file exist. */
async function ensureQueueFile() {
  try {
    await fs.mkdir(QUEUE_DIR, { recursive: true });
    try {
      await fs.access(QUEUE_FILE);
    } catch {
      await fs.writeFile(QUEUE_FILE, JSON.stringify([], null, 2), 'utf8');
    }
  } catch (err) {
    console.warn('[emailQueue] Warning: Could not create queue file directory:', err.message);
  }
}

/** Reads queue items from disk. */
export async function readEmailQueue() {
  await ensureQueueFile();
  try {
    const data = await fs.readFile(QUEUE_FILE, 'utf8');
    return JSON.parse(data || '[]');
  } catch {
    return [];
  }
}

/** Writes queue items atomically to disk. */
export async function writeEmailQueue(queue) {
  await ensureQueueFile();
  try {
    const tmpFile = `${QUEUE_FILE}.tmp.${Date.now()}`;
    await fs.writeFile(tmpFile, JSON.stringify(queue, null, 2), 'utf8');
    await fs.rename(tmpFile, QUEUE_FILE);
  } catch (err) {
    console.error('[emailQueue] Failed to write email queue to disk:', err.message);
  }
}

/**
 * Enqueues a failed or pending email job for background retry.
 */
export async function enqueueEmailJob({ id, event, orderId, recipients, subject, html, error }) {
  try {
    const queue = await readEmailQueue();

    // Idempotency check: prevent duplicate pending jobs for same event + order
    const existing = queue.find((item) => item.id === id && item.status === 'pending');
    if (existing) return existing;

    const job = {
      id,
      event,
      orderId,
      recipients,
      subject,
      html,
      status: 'pending',
      attempts: 1,
      lastError: error || '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    queue.push(job);
    await writeEmailQueue(queue);
    console.log(`[emailQueue] Enqueued job ${id} for background retry.`);
    return job;
  } catch (err) {
    console.error('[emailQueue] Error enqueuing email job:', err.message);
    return null;
  }
}

/**
 * Cron Processor for pending queue retries.
 */
export async function processPendingEmailQueue({ cronSecret } = {}) {
  const configuredSecret = process.env.CRON_SECRET;
  if (configuredSecret && cronSecret !== configuredSecret) {
    throw new Error('Unauthorized: Invalid or missing Cron Secret token.');
  }

  const queue = await readEmailQueue();
  const pendingJobs = queue.filter(
    (job) => job.status === 'pending' && job.attempts < MAX_ATTEMPTS
  );

  if (pendingJobs.length === 0) {
    return { success: true, processed: 0, sent: 0, failed: 0 };
  }

  // Import dynamically to avoid circular dependencies
  const { sendDirectEmail } = await import('./emailService');

  let processed = 0;
  let sent = 0;
  let failed = 0;

  for (const job of pendingJobs) {
    processed++;
    job.attempts += 1;
    job.updatedAt = new Date().toISOString();

    try {
      const res = await sendDirectEmail({
        recipients: job.recipients,
        subject: job.subject,
        html: job.html,
      });

      if (res.success) {
        job.status = 'completed';
        job.sentAt = new Date().toISOString();
        sent++;
      } else {
        job.lastError = res.error || 'Dispatch failed';
        if (job.attempts >= MAX_ATTEMPTS) job.status = 'failed';
        failed++;
      }
    } catch (err) {
      job.lastError = err.message;
      if (job.attempts >= MAX_ATTEMPTS) job.status = 'failed';
      failed++;
    }
  }

  await writeEmailQueue(queue);

  return {
    success: true,
    processed,
    sent,
    failed,
    mockMode: getMailConfig().testMode,
  };
}
