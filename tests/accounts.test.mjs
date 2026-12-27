import test from 'node:test';
import assert from 'node:assert/strict';
import { records, plan } from '../src/lib/accounts/rules.mjs';
import { requestsFor } from '../src/lib/accounts/service.js';
import { computeStockReconciliationPlan } from '../src/lib/orders/reservationService.js';
import { computePipeline } from '../src/lib/otdDashboard/otdMetrics.mjs';
import { buildOrderTimeline } from '../src/lib/orders/orderTracker.js';
const date = '2026-01-01',
  now = date + 'T12:00:00Z',
  credit = { type: 'Credit Payment', due: '2026-01-31', remarks: 'Checked' };
function fixture(limit = 50000) {
  const db = {
    Orders: [],
    Order_Items: [],
    Invoices: [],
    Invoice_Items: [],
    Payments: [],
    Dispatch: [],
    Activity_Log: [],
  };
  for (const id of ['A', 'B']) {
    db.Orders.push({
      'Order ID': id,
      'Customer ID': 'C',
      'Order Status': 'Available',
      'Total Order Amount': 50000,
    });
    db.Order_Items.push({
      'Order ID': id,
      'Order Item ID': id + '1',
      'Part No': 'P',
      'Ordered Qty': 2,
      'Reserved Qty': 2,
      'Required Qty': 2,
      'Available Qty': 2,
      'Unit Price': 25000,
      'Total Amount': 50000,
      'Basic Amount': 50000,
    });
  }
  const rows = () =>
    records(db, { C: { eligible: true, limit, days: 30 } }, date);
  function run(action, data = {}, modules = 'all', fail = false) {
    const ops = plan(
      rows(),
      { action, orderId: 'A', ...data },
      { sub: 'test', moduleAccess: modules },
      now,
      date,
    );
    if (fail) throw Error('simulated write failure');
    for (const { index, sheet, values } of ops) {
      if (index == null) db[sheet].push(values);
      else Object.assign(db[sheet][index], values);
    }
    return ops.length;
  }
  for (const list of Object.values(db)) {
    const append = list.push.bind(list);
    list.push = (row) => append({ ...row, _index: list.length });
    list.forEach((row, i) => (row._index = i));
  }
  const record = (amount, reference = 'test') =>
    run('record', { amount, reference, mode: 'UPI', date });
  const verify = () =>
    run('verify', { paymentId: db.Payments.at(-1)['Payment ID'] });
  return { db, rows, run, record, verify };
}
test('immediate, multiple receipts, duplicate clicks, verified allocation, dispatch', () => {
  const { db, run, record, verify, rows } = fixture();
  assert.throws(() => run('invoice', {}, ['invoice']));
  run('send', {}, ['order']);
  assert.equal(run('send'), 0);
  record(20000);
  assert.equal(record(20000), 0);
  assert.equal(rows()[0].paid, 0);
  const full = { type: 'Immediate Payment' };
  assert.throws(() => run('approve', full));
  verify();
  assert.throws(() => run('approve', full));
  assert.throws(() => record(30001, 'other'));
  assert.throws(() => record(-1));
  record(30000, 'other');
  verify();
  run('approve', full);
  assert.equal(run('approve', full), 0);
  run('invoice', {}, ['invoice']);
  assert.equal(run('invoice'), 0);
  assert.equal(db.Payments.length, 2);
  assert.ok(
    db.Payments.every((p) => p['Invoice ID'] === db.Invoices[0]['Invoice ID']),
  );
  assert.equal(rows()[0].paymentStatus, 'Fully Paid');
  run('dispatch');
  assert.equal(run('dispatch'), 0);
  assert.equal(db.Dispatch.length, 1);
  assert.equal(rows()[0].stage, 'Dispatch');
});
for (const paid of [0, 25000, 12345.67])
  test('credit exposure and delivered receipt ' + paid, () => {
    const { db, run, record, verify, rows } = fixture();
    run('send');
    if (paid) {
      record(paid);
      verify();
    }
    run(
      'approve',
      { ...credit, type: paid ? 'Partial Payment' : 'Credit Payment' },
      ['accounts'],
    );
    assert.equal(rows()[1].previous, 50000 - paid);
    run('send', { orderId: 'B' });
    assert.throws(() => run('approve', { orderId: 'B', ...credit }));
    run('invoice');
    run('dispatch');
    assert.equal(rows()[0].paymentStatus, paid ? 'Partially Paid' : 'Unpaid');
    db.Orders[0]['Order Status'] = 'Delivered';
    record(50000 - paid, 'final');
    verify();
    assert.equal(rows()[0].balance, 0);
    run('reverse', {
      paymentId: db.Payments.at(-1)['Payment ID'],
      remarks: 'correction',
    });
    assert.equal(rows()[0].balance, 50000 - paid);
    assert.equal(rows()[0].stage, 'Delivered');
  });
test('hold, roles, shortage, invalid credit, failed batch and retry', () => {
  const { run, db, rows } = fixture(49999);
  db.Order_Items[0]['Reserved Qty'] = 1;
  assert.throws(() => run('send'));
  db.Order_Items[0]['Reserved Qty'] = 2;
  assert.throws(() => run('send', {}, 'all', true));
  assert.equal(rows()[0].account, null);
  run('send');
  assert.throws(() => run('hold'));
  run('hold', { remarks: 'review' });
  assert.throws(() => run('invoice'));
  run('resume');
  assert.throws(() => run('approve', credit, ['invoice']), /Access denied/);
  assert.throws(() => run('approve', credit), /Credit unavailable/);
  assert.throws(
    () => run('approve', { ...credit, override: true }),
    /Credit unavailable/,
  );
  assert.throws(
    () =>
      requestsFor(
        [{ sheet: 'Orders', values: { missing: 1 } }],
        { Orders: [] },
        { Orders: 1 },
      ),
    /header/,
  );
});
test('approval invalidation, timeline and pipeline', () => {
  const { run, db, rows } = fixture();
  run('send');
  run('approve', credit);
  const order = {
    orderId: 'A',
    orderStatus: 'Invoice',
    accounts: rows()[0].account,
  };
  const t = buildOrderTimeline(order, [], {});
  assert.ok(t.stages.find((s) => s.key === 'approved').isoDate);
  assert.ok(!t.stages.find((s) => s.key === 'payment'));
  db.Orders[0]['Payment Terms'] = 'changed';
  assert.throws(() => run('invoice'));
  run('resume');
  assert.equal(
    computePipeline([{ orderId: 'A', orderStatus: 'Accounts' }], {
      A: { payments: [{}] },
    }).stages.Accounts,
    1,
  );
});
test('protected stock, cancellation and already deducted dispatch', () => {
  const { run, db } = fixture();
  run('send');
  run('hold', { remarks: 'check' });
  const stage = (qty) =>
    computeStockReconciliationPlan({
      inventoryRecords: [
        { hasPartNo: true, partNo: 'P', calc: { totalQty: qty } },
      ],
      orderRows: db.Orders,
      itemRows: db.Order_Items,
    }).orderStatusesMap.B;
  assert.equal(stage(2), 'Material Required');
  db.Orders[0]['Order Status'] = 'Cancelled';
  assert.equal(stage(2), 'Available');
  db.Orders[0]['Order Status'] = 'Delivery';
  db.Order_Items[0]['Dispatched Qty'] = 2;
  assert.equal(stage(2), 'Available');
});

test('credit date, missing policy and overdue exposure fail closed', () => {
  const { db, run, rows } = fixture(200000);
  run('send');
  for (const due of ['', '2026-02-30', '2025-12-31', '2026-02-01']) {
    assert.throws(() => run('approve', { ...credit, due }));
  }
  assert.equal(records(db, {}, date)[0].eligible, false);
  assert.equal(rows()[0].previous, null);
  run('approve', credit);
  const later = records(
    db,
    { C: { eligible: true, limit: 200000, days: 30 } },
    '2026-02-02',
  );
  assert.equal(later[1].overdueAmount, 50000);
  assert.equal(later[1].eligible, false);
});
test('legacy invoices remain separate, verified receipts counted once and missing due dates block credit', () => {
  const { db, rows } = fixture(200000);
  db.Orders[1]['Order Status'] = 'Delivered';
  for (const id of ['legacy1', 'legacy2'])
    db.Invoices.push({
      'Invoice ID': id,
      'Order ID': 'B',
      'Total Invoice Amount': 25000,
    });
  db.Payments.push({
    'Payment ID': 'old',
    'Invoice ID': 'legacy1',
    'Payment Status': 'Verified',
    'Payment Amount': 15000,
  });
  db.Payments.push({
    'Payment ID': 'other',
    'Invoice ID': 'legacy2',
    'Payment Status': 'Pending',
    'Payment Amount': 5000,
  });
  const r = rows();
  assert.equal(r[0].previous, 35000);
  assert.equal(r[0].eligible, false);
  assert.equal(r[1].account, null);
});
test('shared financial summary excludes pending and reversed receipts from verified totals', async () => {
  const { getFinancialSummaryEngine } = await import(
    '../src/lib/payments/financialSummaryService.js'
  );
  const { db, run, record, verify } = fixture();
  run('send');
  record(20000);
  verify();
  record(10000, 'second');
  const read = async () =>
    (
      await getFinancialSummaryEngine({
        ordersRows: db.Orders,
        invoiceRows: db.Invoices,
        paymentRows: db.Payments,
        customerRows: [],
      })
    ).getOrderFinancialSummary('A');
  assert.equal((await read()).outstandingAmount, 30000);
  run('reverse', {
    paymentId: db.Payments[0]['Payment ID'],
    remarks: 'wrong reference',
  });
  assert.equal((await read()).outstandingAmount, 50000);
});
test('named range revision protects batch and cell writes preserve surrounding columns', () => {
  const requests = requestsFor(
    [{ sheet: 'Orders', index: 3, values: { 'Accounts Record': '=literal' } }],
    { Orders: ['Order ID', 'Accounts Record'] },
    { Orders: 5 },
    { namedRangeId: 'prior' },
  );
  assert.equal(requests[0].deleteNamedRange.namedRangeId, 'prior');
  assert.ok(requests[1].addNamedRange.namedRange);
  assert.deepEqual(requests[2].updateCells.start, {
    sheetId: 5,
    rowIndex: 3,
    columnIndex: 1,
  });
  assert.equal(
    requests[2].updateCells.rows[0].values[0].userEnteredValue.stringValue,
    '=literal',
  );
});

test('coordinated single-click verify & send to invoice for immediate and partial payments', () => {
  const { db, run, rows } = fixture();
  run('send');

  // Single-click immediate payment approval
  run('approve', {
    type: 'Immediate Payment',
    amount: 50000,
    reference: 'COORD-REF-001',
    mode: 'Bank Transfer',
    date: '2026-01-01',
    remarks: 'Approved with immediate payment',
  });

  assert.equal(rows()[0].stage, 'Invoice');
  assert.equal(rows()[0].account.status, 'Approved');
  assert.equal(rows()[0].paid, 50000);
  assert.equal(rows()[0].balance, 0);
  assert.equal(db.Payments.length, 1);
  assert.equal(db.Payments[0]['Payment Status'], 'Verified');
  assert.equal(db.Payments[0]['Transaction Reference'], 'COORD-REF-001');

  // Second fixture for partial payment
  const { db: db2, run: run2, rows: rows2 } = fixture(100000);
  run2('send', { orderId: 'A' });
  run2('approve', {
    orderId: 'A',
    type: 'Partial Payment',
    amount: 20000,
    reference: 'PART-REF-002',
    mode: 'UPI',
    date: '2026-01-01',
    due: '2026-01-25',
    remarks: 'Approved with partial upfront + credit',
  });

  assert.equal(rows2()[0].stage, 'Invoice');
  assert.equal(rows2()[0].account.status, 'Approved');
  assert.equal(rows2()[0].paid, 20000);
  assert.equal(rows2()[0].balance, 30000);
  assert.equal(db2.Payments.length, 1);
  assert.equal(db2.Payments[0]['Payment Status'], 'Verified');
});

test('unconfigured customer policy defaults to ineligible, while explicit DB policy enables credit', () => {
  const { db } = fixture(null);
  // Without configured credit policy in DB/policies map:
  const rUnconfigured = records(db, {}, '2026-01-01');
  assert.equal(rUnconfigured[0].eligible, false);
  assert.equal(rUnconfigured[0].limit == null, true);
  assert.equal(rUnconfigured[0].available == null, true);

  // With explicit DB policy for Customer C:
  const dbPolicies = {
    C: { eligible: true, allowed: true, limit: 150000, days: 45, status: 'Active' },
  };
  const rConfigured = records(db, dbPolicies, '2026-01-01');
  assert.equal(rConfigured[0].eligible, true);
  assert.equal(rConfigured[0].limit, 150000);
  assert.equal(rConfigured[0].days, 45);
  assert.equal(rConfigured[0].available, 150000);
});


