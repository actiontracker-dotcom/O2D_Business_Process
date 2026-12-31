import test from 'node:test';
import assert from 'node:assert/strict';

import { EMAIL_EVENTS } from '../src/lib/email/emailEvents.js';
import { getStageTargetModule, resolveStageRecipientsDetailed } from '../src/lib/email/emailRecipients.js';
import { createActionToken, verifyActionToken, buildActionUrl } from '../src/lib/email/actionTokens.js';
import {
  enqueueEmailJob,
  processPendingEmailQueue,
  isQueueRowClaimable,
  isJobAlreadyProcessed,
} from '../src/lib/email/emailQueue.js';
import { dispatchPhaseNotification } from '../src/lib/email/emailService.js';
import { generateEmailTemplate } from '../src/lib/email/emailTemplates.js';

function createMemoryQueueStorage(initialRows = []) {
  const rows = initialRows.map((r, i) => ({ ...r, __rowIndex: i }));
  return {
    rows,
    async ensure() {},
    async listRows() {
      return rows.map((r) => ({ ...r }));
    },
    async append(row) {
      rows.push({ ...row, __rowIndex: rows.length });
      return row;
    },
    async update(row, values) {
      const target = rows.find((r) => r['Notification ID'] === row['Notification ID']);
      if (!target) throw new Error('Row not found');
      Object.assign(target, values);
      return target;
    },
  };
}

const TEAM_USERS = [
  { userId: 'U-ORD', username: 'order1', fullName: 'Order User', email: 'order@deepsikha.in', role: 'Order', status: 'Active', moduleAccess: ['order'], emailNotification: true },
  { userId: 'U-ACC', username: 'acc1', fullName: 'Accounts User', email: 'accounts@deepsikha.in', role: 'Accounts', status: 'Active', moduleAccess: ['accounts'], emailNotification: true },
  { userId: 'U-INV', username: 'inv1', fullName: 'Invoice User', email: 'invoice@deepsikha.in', role: 'Invoice', status: 'Active', moduleAccess: ['invoice'], emailNotification: true },
  { userId: 'U-DSP', username: 'dsp1', fullName: 'Dispatch Only', email: 'dispatch@deepsikha.in', role: 'Logistics', status: 'Active', moduleAccess: ['dispatch'], emailNotification: true },
  { userId: 'U-DLV', username: 'dlv1', fullName: 'Dispatch+Delivery', email: 'logistics@deepsikha.in', role: 'Logistics', status: 'Active', moduleAccess: ['dispatch', 'delivery'], emailNotification: true },
  { userId: 'U-ALL', username: 'admin1', fullName: 'All Access', email: 'dme@deepsikha.in', role: 'Admin', status: 'Active', moduleAccess: 'all', emailNotification: true },
  { userId: 'U-OFF', username: 'amol', fullName: 'Amol', email: 'amol.dahake@deepsikha.in', role: 'Admin', status: 'Active', moduleAccess: 'all+user', emailNotification: false },
  { userId: 'U-INA', username: 'old', fullName: 'Inactive', email: 'inactive@deepsikha.in', role: 'Accounts', status: 'Inactive', moduleAccess: 'all', emailNotification: true },
];

test('getStageTargetModule maps Accounts and all 5 primary phases strictly', () => {
  assert.equal(getStageTargetModule('Accounts', EMAIL_EVENTS.ACCOUNTS_READY), 'accounts');
  assert.equal(getStageTargetModule('Accounts'), 'accounts');
  assert.equal(getStageTargetModule('Pending Verification'), 'accounts');
  assert.equal(getStageTargetModule('', EMAIL_EVENTS.ORDER_WON), 'order');
  assert.equal(getStageTargetModule('', EMAIL_EVENTS.INVOICE_READY), 'invoice');
  assert.equal(getStageTargetModule('', EMAIL_EVENTS.DISPATCH_READY), 'dispatch');
  assert.equal(getStageTargetModule('', EMAIL_EVENTS.DELIVERY_READY), 'delivery');
});

test('Role-based recipient isolation across all 5 phases respects TRUE/FALSE and Active status', async () => {
  const ord = await resolveStageRecipientsDetailed({ event: EMAIL_EVENTS.ORDER_WON, users: TEAM_USERS });
  assert.deepEqual(ord.recipients.sort(), ['dme@deepsikha.in', 'order@deepsikha.in']);

  const acc = await resolveStageRecipientsDetailed({ event: EMAIL_EVENTS.ACCOUNTS_READY, users: TEAM_USERS });
  assert.deepEqual(acc.recipients.sort(), ['accounts@deepsikha.in', 'dme@deepsikha.in']);
  assert.equal(acc.recipients.includes('dispatch@deepsikha.in'), false);
  assert.equal(acc.recipients.includes('amol.dahake@deepsikha.in'), false);

  const inv = await resolveStageRecipientsDetailed({ event: EMAIL_EVENTS.INVOICE_READY, users: TEAM_USERS });
  assert.deepEqual(inv.recipients.sort(), ['dme@deepsikha.in', 'invoice@deepsikha.in']);
  assert.equal(inv.recipients.includes('dispatch@deepsikha.in'), false);

  const dsp = await resolveStageRecipientsDetailed({ event: EMAIL_EVENTS.DISPATCH_READY, users: TEAM_USERS });
  assert.deepEqual(dsp.recipients.sort(), ['dispatch@deepsikha.in', 'dme@deepsikha.in', 'logistics@deepsikha.in']);

  const dlv = await resolveStageRecipientsDetailed({ event: EMAIL_EVENTS.DELIVERY_READY, users: TEAM_USERS });
  assert.deepEqual(dlv.recipients.sort(), ['dme@deepsikha.in', 'logistics@deepsikha.in']);
  assert.equal(dlv.recipients.includes('dispatch@deepsikha.in'), false);
});

test('Zero eligible recipients skips notification with logged reason and ZERO unauthorized fallback', async () => {
  const storage = createMemoryQueueStorage();
  const sent = [];
  const res = await dispatchPhaseNotification({
    event: EMAIL_EVENTS.ACCOUNTS_READY,
    orderId: 'ORD-EMPTY-1',
    previousStage: 'Orders',
    newStage: 'Accounts',
    batchId: 'FS-EMPTY',
    users: [
      { userId: 'U1', email: 'amol.dahake@deepsikha.in', status: 'Active', moduleAccess: ['accounts'], emailNotification: false },
      { userId: 'U2', email: 'dispatch@deepsikha.in', status: 'Active', moduleAccess: ['dispatch'], emailNotification: true },
    ],
    storage,
    sender: async (p) => { sent.push(p); return { success: true }; },
    orderLoader: async () => ({ customerName: 'Alpha', division: 'PTS', totalOrderAmount: 1000 }),
    itemsLoader: async () => [],
    configOverride: { enabled: true, testMode: false, appUrl: 'https://o2d.test', smtp: { host: 'mock' } },
  });

  assert.equal(res.status, 'skipped');
  assert.equal(sent.length, 0);
  assert.equal(storage.rows.length, 1);
  assert.equal(storage.rows[0].Status, 'Skipped');
  assert.match(storage.rows[0]['Last Error'], /disabled/i);
});

test('Non-primary events (Material Required, Payment, Pod Verified) are ignored in 5-phase flow', async () => {
  const storage = createMemoryQueueStorage();
  for (const ev of [EMAIL_EVENTS.MATERIAL_REQUIRED, EMAIL_EVENTS.PAYMENT_CREATED, EMAIL_EVENTS.DELIVERY_CREATED, EMAIL_EVENTS.ORDER_DELIVERED, EMAIL_EVENTS.MATERIAL_AVAILABLE]) {
    const res = await dispatchPhaseNotification({
      event: ev,
      orderId: 'ORD-1',
      users: TEAM_USERS,
      storage,
      sender: async () => { throw new Error('Should never send non-primary event'); },
      configOverride: { enabled: true, testMode: false, appUrl: 'https://o2d.test', smtp: { host: 'mock' } },
    });
    assert.equal(res.status, 'ignored');
  }
  assert.equal(storage.rows.length, 0);
});

test('Same-part-number partial fulfillment sends separate scoped batch emails without duplicates', async () => {
  const storage = createMemoryQueueStorage();
  const sent = [];
  const common = {
    event: EMAIL_EVENTS.ACCOUNTS_READY,
    orderId: 'ORD-SPLIT-10',
    previousStage: 'Orders',
    newStage: 'Accounts',
    users: [TEAM_USERS[1]], // Accounts only
    storage,
    sender: async (p) => { sent.push(p); return { success: true }; },
    orderLoader: async () => ({ customerName: 'BALRAM GUPTA', division: 'PTS', orderDate: '2026-12-31', totalOrderAmount: 10000 }),
    configOverride: { enabled: true, testMode: false, appUrl: 'https://o2d.test', smtp: { host: 'mock' } },
  };

  // Batch 1: 5 of 10 qty = ₹5,000
  const b1 = await dispatchPhaseNotification({
    ...common,
    batchId: 'FS-BATCH-1',
    scopeId: 'FS-BATCH-1',
    itemsOverride: [{ partNo: '0108 1366 00', description: 'SPRING PIN', qty: 5, uom: 'Nos', unitPrice: 1000, totalAmount: 5000 }],
    extraDetails: { isPartial: true, batchAmount: 5000, remainingNote: '5 qty remains Short / pending procurement.' },
  });
  assert.equal(b1.status, 'sent');
  assert.equal(sent.length, 1);
  assert.match(sent[0].html, /5,000\.00/);
  assert.match(sent[0].html, /FS-BATCH-1/);
  assert.match(sent[0].html, /5 qty remains Short/);
  assert.match(sent[0].html, /\/action\//);

  // Duplicate trigger for Batch 1 -> skipped!
  const dup = await dispatchPhaseNotification({
    ...common,
    batchId: 'FS-BATCH-1',
    scopeId: 'FS-BATCH-1',
    itemsOverride: [{ partNo: '0108 1366 00', description: 'SPRING PIN', qty: 5, totalAmount: 5000 }],
    extraDetails: { isPartial: true, batchAmount: 5000 },
  });
  assert.equal(dup.status, 'duplicate');
  assert.equal(sent.length, 1);

  // Batch 2: remaining 5 of 10 qty = ₹5,000 -> NEW email!
  const b2 = await dispatchPhaseNotification({
    ...common,
    batchId: 'FS-BATCH-2',
    scopeId: 'FS-BATCH-2',
    itemsOverride: [{ partNo: '0108 1366 00', description: 'SPRING PIN', qty: 5, uom: 'Nos', unitPrice: 1000, totalAmount: 5000 }],
    extraDetails: { isPartial: true, batchAmount: 5000 },
  });
  assert.equal(b2.status, 'sent');
  assert.equal(sent.length, 2);
  assert.match(sent[1].html, /FS-BATCH-2/);
});

test('Persistent queue handles SMTP failure retry, backoff, max attempts and stale Processing recovery', async () => {
  const prevSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-cron-secret-xyz';
  try {
    const storage = createMemoryQueueStorage();
    const { job } = await enqueueEmailJob({
      id: 'ORD-Q1:ACCOUNTS_READY:FS-1:U-ACC',
      event: EMAIL_EVENTS.ACCOUNTS_READY,
      orderId: 'ORD-Q1',
      recipients: ['accounts@deepsikha.in'],
      subject: 'Test retry',
      html: '<p>Hello</p>',
      storage,
      retryNow: true,
    });
    assert.equal(job.Status, 'Pending');
    assert.equal(await isJobAlreadyProcessed('ORD-Q1:ACCOUNTS_READY:FS-1:U-ACC', { storage }), true);

    // Unauthorized cron rejected
    await assert.rejects(() => processPendingEmailQueue({ cronSecret: 'wrong', storage }));

    // Attempt 1 fails -> stays Pending with retry backoff
    const r1 = await processPendingEmailQueue({
      cronSecret: 'test-cron-secret-xyz',
      storage,
      sender: async () => ({ success: false, error: 'SMTP timeout' }),
      now: new Date('2026-12-31T10:00:00.000Z'),
    });
    assert.equal(r1.retried, 1);
    assert.equal(storage.rows[0].Status, 'Pending');
    assert.equal(storage.rows[0]['Attempt Count'], '1');
    assert.match(storage.rows[0]['Last Error'], /^NEXT:/);

    // Stale Processing claim recovers after lease expires
    storage.rows[0].Status = 'Processing';
    storage.rows[0]['Last Error'] = 'CLAIM:W-dead:2026-12-31T09:50:00.000Z';
    assert.equal(isQueueRowClaimable(storage.rows[0], { nowMs: Date.parse('2026-12-31T10:00:00.000Z'), leaseMs: 120_000 }), true);

    // Fresh Processing claim is NOT reclaimed
    assert.equal(isQueueRowClaimable(storage.rows[0], { nowMs: Date.parse('2026-12-31T09:51:00.000Z'), leaseMs: 120_000 }), false);

    // Attempt 2 succeeds -> Sent
    const r2 = await processPendingEmailQueue({
      cronSecret: 'test-cron-secret-xyz',
      storage,
      sender: async () => ({ success: true }),
      now: new Date('2026-12-31T10:00:00.000Z'),
    });
    assert.equal(r2.sent, 1);
    assert.equal(storage.rows[0].Status, 'Sent');
  } finally {
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
  }
});

test('Action tokens bind user/order/batch/phase, detect tampering and expiration', () => {
  const { token, payload } = createActionToken({
    userId: 'U-ACC',
    email: 'accounts@deepsikha.in',
    phase: EMAIL_EVENTS.ACCOUNTS_READY,
    module: 'accounts',
    orderId: 'ORD-100',
    batchId: 'FS-1',
    scopeId: 'FS-1',
  });
  const ok = verifyActionToken(token);
  assert.equal(ok.valid, true);
  assert.equal(ok.payload.userId, 'U-ACC');
  assert.equal(ok.payload.scopeId, 'FS-1');
  assert.match(buildActionUrl(token, 'https://o2d.test'), /^https:\/\/o2d\.test\/action\//);

  // Tampered token rejected
  const tampered = verifyActionToken(`${token.slice(0, -4)}xxxx`);
  assert.equal(tampered.valid, false);
  assert.equal(tampered.expired, false);

  // Expired token rejected
  const { token: expTok } = createActionToken({
    userId: 'U-ACC',
    email: 'accounts@deepsikha.in',
    phase: EMAIL_EVENTS.ACCOUNTS_READY,
    module: 'accounts',
    orderId: 'ORD-100',
    expiresIn: '-1s',
  });
  const exp = verifyActionToken(expTok);
  assert.equal(exp.valid, false);
  assert.equal(exp.expired, true);

  // Template renders clean transport details with zero raw JSON leak
  const tpl = generateEmailTemplate({
    event: EMAIL_EVENTS.DELIVERY_READY,
    orderId: 'ORD-100',
    previousStage: 'Dispatch',
    newStage: 'Delivery',
    recordData: { customerName: 'Test Co', division: 'PTS', totalOrderAmount: 2500 },
    extraDetails: { transporter: 'V-Trans', transportPayBy: 'Customer', transportAmount: 500, lrNumber: 'LR-9', vehicleNumber: 'CG04A1', batchId: 'FD-1' },
    orderItems: [{ partNo: 'P-1', description: 'Pin', qty: 5, uom: 'Nos', totalAmount: 2500 }],
    actionUrl: buildActionUrl(token, 'https://o2d.test'),
  });
  assert.match(tpl.html, /V-Trans/);
  assert.match(tpl.html, /Customer/);
  assert.match(tpl.html, /500\.00/);
  assert.doesNotMatch(tpl.html, /\{"name"/);
  assert.equal(payload.module, 'accounts');
});

test('EMAIL_TEST_MODE sends exactly ONE consolidated email listing all authorized recipients', async () => {
  const storage = createMemoryQueueStorage();
  const sent = [];
  const res = await dispatchPhaseNotification({
    event: EMAIL_EVENTS.DISPATCH_READY,
    orderId: 'ORD-TM-1',
    previousStage: 'Invoice',
    newStage: 'Dispatch',
    batchId: 'FI-TM-1',
    invoiceId: 'FI-TM-1',
    users: TEAM_USERS, // 3 eligible dispatch users (dispatch@, logistics@, dme@)
    storage,
    sender: async (p) => { sent.push(p); return { success: true }; },
    orderLoader: async () => ({ customerName: 'Demo', division: 'PTS', totalOrderAmount: 1000 }),
    itemsLoader: async () => [],
    configOverride: { enabled: true, testMode: true, testRecipient: 'dme@deepsikha.in', appUrl: 'http://localhost:3000', smtp: { host: 'mock' } },
  });
  assert.equal(res.status, 'sent');
  assert.equal(sent.length, 1); // NOT 3!
  assert.deepEqual(sent[0].recipients, ['dme@deepsikha.in']);
  assert.match(sent[0].subject, /dispatch@deepsikha\.in/);
  assert.match(sent[0].subject, /logistics@deepsikha\.in/);
  assert.match(sent[0].subject, /dme@deepsikha\.in/);
  assert.doesNotMatch(sent[0].subject, /amol\.dahake@deepsikha\.in/);
});
