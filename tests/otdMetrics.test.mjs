import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_PIPELINE_STAGES,
  PIPELINE_STAGE_LABELS,
  classifyOrderForPipeline,
  computeInvoiceBalances,
  computePipeline,
  findDuplicateInvoices,
  findDuplicateItems,
  findOrderValueMismatches,
  isDateInRange,
  isPendingMR,
  isValidISODate,
  matchesActivityDate,
  orderHasCompletedDelivery,
  orderMaterialRequired,
  orderReadyForBilling,
  orderReadyForDispatch,
  sumVerifiedPayments,
} from '../src/lib/otdDashboard/otdMetrics.mjs';

const order = (overrides = {}) => ({
  orderId: 'ORD-1',
  orderDate: '2026-10-01',
  orderStatus: 'Processing',
  totalOrderAmount: 0,
  ...overrides,
});

const item = (overrides = {}) => ({
  orderItemId: 'ITEM-1',
  orderId: 'ORD-1',
  itemStatus: 'Ready',
  orderedQty: 1,
  unitPrice: 10,
  totalAmount: 10,
  ...overrides,
});

const invoice = (overrides = {}) => ({
  invoiceId: 'INV-1',
  orderId: 'ORD-1',
  invoiceDate: '2026-10-01',
  totalInvoiceAmount: 100,
  invoiceStatus: 'Draft',
  ...overrides,
});

const payment = (overrides = {}) => ({
  paymentId: 'PAY-1',
  invoiceId: 'INV-1',
  orderId: 'ORD-1',
  paymentAmount: 100,
  paymentDate: '2026-10-01',
  paymentStatus: 'Verified',
  ...overrides,
});

const mr = (overrides = {}) => ({
  mrId: 'MR-1',
  orderId: 'ORD-1',
  requestDate: '2026-10-01',
  status: 'Pending',
  ...overrides,
});

const dispatch = (overrides = {}) => ({
  dispatchId: 'DSP-1',
  orderId: 'ORD-1',
  dispatchStatus: 'Pending',
  ...overrides,
});

const delivery = (overrides = {}) => ({
  deliveryId: 'DLV-1',
  orderId: 'ORD-1',
  deliveryStatus: 'Completed',
  ...overrides,
});

// ---------------------------------------------------------------------------
// The reported bug: a delivered order must never sit in Processing
// ---------------------------------------------------------------------------

test('a completed Delivery keeps the order out of Processing even if Order Status is stale', () => {
  // Mirrors the J J ENTERPRISES record: order + delivery completed but the
  // order header had not caught up yet.
  const stale = order({ orderId: 'JJ', orderStatus: 'Processing' });
  const result = classifyOrderForPipeline(stale, {
    items: [item({ orderId: 'JJ', itemStatus: 'Ready' })],
    deliveries: [delivery({ orderId: 'JJ' })],
  });

  assert.equal(result.bucket, 'Delivered');
  assert.equal(result.notes.length, 1);
  assert.match(result.notes[0], /stale/i);

  const pipeline = computePipeline([stale], {
    JJ: { items: [item({ orderId: 'JJ' })], deliveries: [delivery({ orderId: 'JJ' })] },
  });
  assert.equal(pipeline.stages.Delivered, 1);
  assert.equal(pipeline.stages.Processing, 0);
  assert.equal(pipeline.stages['Ready for Billing'], 0);
  assert.equal(pipeline.stages.MRs, 0);
  assert.equal(pipeline.stages.Invoice, 0);
  assert.equal(pipeline.stages.Dispatch, 0);
  assert.equal(pipeline.stages['Pending Deliveries'], 0);
});

test('Delivered status wins even when the order has no related rows, and is reported', () => {
  const result = classifyOrderForPipeline(order({ orderStatus: 'Delivered' }), {});
  assert.equal(result.bucket, 'Delivered');
  assert.deepEqual(result.notes, ['Delivered status without a completed Delivery record']);
});

// ---------------------------------------------------------------------------
// Closed / Cancelled precedence
// ---------------------------------------------------------------------------

test('Closed is final: it is never counted as Delivered even with a completed Delivery', () => {
  const closed = order({ orderId: 'C1', orderStatus: 'Closed' });
  const result = classifyOrderForPipeline(closed, { deliveries: [delivery({ orderId: 'C1' })] });
  assert.equal(result.bucket, 'Closed');

  const pipeline = computePipeline([closed], {
    C1: { deliveries: [delivery({ orderId: 'C1' })] },
  });
  assert.equal(pipeline.stages.Closed, 1);
  assert.equal(pipeline.stages.Delivered, 0);
});

test('Cancelled is excluded from the active pipeline but still reported separately', () => {
  const orders = [
    order({ orderId: 'A', orderStatus: 'Processing' }),
    order({ orderId: 'B', orderStatus: 'Cancelled' }),
  ];
  const result = computePipeline(orders, {});
  assert.equal(result.cancelled, 1);
  assert.equal(result.assignments.has('B'), false);
  assert.equal(result.stages.Orders, 1);
  assert.equal(result.stages.Processing, 1);
  // Cancelled is not one of the pipeline stages, which keeps the stage list
  // mutually exclusive over the eligible population.
  assert.equal(PIPELINE_STAGE_LABELS.includes('Cancelled'), false);
});

// ---------------------------------------------------------------------------
// Dispatch → Pending Deliveries → Delivered
// ---------------------------------------------------------------------------

test('Dispatch, Pending Deliveries and Delivered are distinct lifecycle stages', () => {
  const cases = [
    {
      id: 'PENDING-DISPATCH',
      order: order({ orderId: 'PENDING-DISPATCH', orderStatus: 'Dispatch' }),
      context: { dispatches: [dispatch({ orderId: 'PENDING-DISPATCH' })] },
      bucket: 'Dispatch',
    },
    {
      id: 'DISPATCH-DONE',
      order: order({ orderId: 'DISPATCH-DONE', orderStatus: 'Dispatch' }),
      context: { dispatches: [dispatch({ orderId: 'DISPATCH-DONE', dispatchStatus: 'Completed' })] },
      bucket: 'Pending Deliveries',
    },
    {
      id: 'DELIVERY-PENDING',
      order: order({ orderId: 'DELIVERY-PENDING', orderStatus: 'Delivery' }),
      context: {
        dispatches: [dispatch({ orderId: 'DELIVERY-PENDING', dispatchStatus: 'Completed' })],
        deliveries: [delivery({ orderId: 'DELIVERY-PENDING', deliveryStatus: 'Pending' })],
      },
      bucket: 'Pending Deliveries',
    },
    {
      id: 'DELIVERY-DONE',
      order: order({ orderId: 'DELIVERY-DONE', orderStatus: 'Delivery' }),
      context: {
        dispatches: [dispatch({ orderId: 'DELIVERY-DONE', dispatchStatus: 'Completed' })],
        deliveries: [delivery({ orderId: 'DELIVERY-DONE', deliveryStatus: 'Completed' })],
      },
      bucket: 'Delivered',
    },
  ];

  for (const testCase of cases) {
    const result = classifyOrderForPipeline(testCase.order, testCase.context);
    assert.equal(result.bucket, testCase.bucket, testCase.id);
  }
});

// ---------------------------------------------------------------------------
// Pre-invoice mapping
// ---------------------------------------------------------------------------

test('Ready for Billing and Material Required are mutually exclusive pre-invoice states', () => {
  const ready = order({ orderStatus: 'Processing' });
  const shortage = order({ orderStatus: 'Material Required' });
  assert.equal(orderReadyForBilling(ready, [item()]), true);
  assert.equal(orderMaterialRequired(ready, [item()]), false);
  assert.equal(orderReadyForBilling(shortage, [item({ itemStatus: 'Material Required' })]), false);
  assert.equal(orderMaterialRequired(shortage, [item({ itemStatus: 'Material Required' })]), true);
  // Post-invoice statuses never re-enter the pre-invoice metrics.
  assert.equal(orderReadyForBilling(order({ orderStatus: 'Invoice' }), [item()]), false);
  assert.equal(orderMaterialRequired(order({ orderStatus: 'Invoice' }), [item()]), false);
});

test('Pre-invoice stage is decided by Order Status, not item readiness', () => {
  // The authoritative status stays in Processing even when every item is Ready.
  assert.equal(
    classifyOrderForPipeline(order({ orderStatus: 'Processing' }), {
      items: [item({ itemStatus: 'Ready' })],
    }).bucket,
    'Processing'
  );
  // Neither a pending MR nor ready items promote Processing.
  assert.equal(
    classifyOrderForPipeline(order({ orderStatus: 'Processing' }), {
      items: [item({ itemStatus: 'Ready' })],
      mrs: [mr()],
    }).bucket,
    'Processing'
  );
  assert.equal(classifyOrderForPipeline(order({ orderStatus: 'New' }), {}).bucket, 'Processing');
  assert.equal(classifyOrderForPipeline(order({ orderStatus: 'Won' }), {}).bucket, 'Processing');
  assert.equal(
    classifyOrderForPipeline(order({ orderStatus: 'Material Required' }), {
      items: [item({ itemStatus: 'Material Required' })],
    }).bucket,
    'MRs'
  );
  // Material Available is the existing lifecycle status that confirms the
  // materials-ready/billing-pending stage.
  assert.equal(
    classifyOrderForPipeline(order({ orderStatus: 'Material Available' }), {
      items: [item({ itemStatus: 'Ready' })],
    }).bucket,
    'Ready for Billing'
  );
});

test('Ready for Dispatch requires Dispatch lifecycle and a pending Dispatch record', () => {
  assert.equal(orderReadyForDispatch(order({ orderStatus: 'Dispatch' }), [dispatch()]), true);
  assert.equal(orderReadyForDispatch(order({ orderStatus: 'Dispatch' }), []), false);
  assert.equal(
    orderReadyForDispatch(order({ orderStatus: 'Dispatch' }), [dispatch({ dispatchStatus: 'Completed' })]),
    false
  );
  assert.equal(
    orderReadyForDispatch(order({ orderStatus: 'Dispatch' }), [dispatch({ dispatchStatus: 'Cancelled' })]),
    false
  );
  assert.equal(orderReadyForDispatch(order({ orderStatus: 'Delivered' }), [dispatch()]), false);
  assert.equal(orderReadyForDispatch(order({ orderStatus: 'Closed' }), [dispatch()]), false);
  assert.equal(orderReadyForDispatch(order({ orderStatus: 'Cancelled' }), [dispatch()]), false);
});

// ---------------------------------------------------------------------------
// Exclusivity + reconciliation
// ---------------------------------------------------------------------------

test('Pipeline is mutually exclusive and exhaustive over the eligible population', () => {
  const orders = [
    order({ orderId: 'O1', orderStatus: 'Processing' }), // items ready → still Processing
    order({ orderId: 'O2', orderStatus: 'Material Required' }),
    order({ orderId: 'O3', orderStatus: 'Processing' }), // pending MR → still Processing
    order({ orderId: 'O4', orderStatus: 'Processing' }), // item shortage → Processing
    order({ orderId: 'O5', orderStatus: 'Invoice' }),
    order({ orderId: 'O6', orderStatus: 'Payment' }), // invoice missing → Invoice + note
    order({ orderId: 'O7', orderStatus: 'Dispatch' }),
    order({ orderId: 'O8', orderStatus: 'Dispatch' }), // dispatch missing → Dispatch + note
    order({ orderId: 'O9', orderStatus: 'Delivery' }), // delivery pending
    order({ orderId: 'O10', orderStatus: 'Delivered' }),
    order({ orderId: 'O11', orderStatus: 'Closed' }),
    order({ orderId: 'O12', orderStatus: 'Cancelled' }),
  ];

  const context = {
    O1: { items: [item({ orderId: 'O1' })] },
    O2: { items: [item({ orderId: 'O2', itemStatus: 'Material Required' })] },
    O3: { mrs: [mr({ orderId: 'O3' })], items: [item({ orderId: 'O3', itemStatus: 'Material Required' })] },
    O4: { items: [item({ orderId: 'O4', itemStatus: 'Material Required' })] },
    O5: { invoices: [invoice({ orderId: 'O5' })] },
    O6: {},
    O7: { dispatches: [dispatch({ orderId: 'O7' })] },
    O8: {},
    O9: { dispatches: [dispatch({ orderId: 'O9', dispatchStatus: 'Completed' })] },
    O10: { deliveries: [delivery({ orderId: 'O10' })] },
    O11: {},
    O12: {},
  };

  const result = computePipeline(orders, context);
  assert.deepEqual(result.stages, {
    Orders: 11,
    Processing: 3,
    'Ready for Billing': 0,
    MRs: 1,
    Invoice: 2,
    Dispatch: 2,
    'Pending Deliveries': 1,
    Delivered: 1,
    Closed: 1,
  });
  assert.equal(result.cancelled, 1);
  assert.deepEqual(result.unresolved, []);
  assert.deepEqual(
    result.notes.map((row) => row.orderId).sort(),
    ['O6', 'O8', 'O9']
  );

  // Exactly one stage per order, and the downstream stages reconcile.
  assert.equal(result.assignments.size, 11);
  assert.equal(new Set(result.assignments.values()).size <= PIPELINE_STAGE_LABELS.length - 1, true);
  const downstream = PIPELINE_STAGE_LABELS.slice(1).reduce((sum, label) => sum + result.stages[label], 0);
  assert.equal(downstream, result.stages.Orders);
  assert.equal(result.downstreamTotal, result.included);
  assert.equal(result.included, 11);

  // Order-based KPI counts are derived from the same assignments, so they
  // match the stage counts exactly.
  const countStage = (stage) => [...result.assignments.values()].filter((s) => s === stage).length;
  assert.equal(countStage('Delivered'), result.stages.Delivered);
  assert.equal(countStage('Pending Deliveries'), result.stages['Pending Deliveries']);
  assert.equal(countStage('Closed'), result.stages.Closed);
  assert.equal(countStage('Ready for Billing'), result.stages['Ready for Billing']);
  assert.equal(countStage('Dispatch'), result.stages.Dispatch);
  assert.equal(countStage('MRs'), result.stages.MRs);
});

test('Pending Orders excludes Delivered, Closed and Cancelled', () => {
  const orders = [
    order({ orderId: 'P', orderStatus: 'Processing' }),
    order({ orderId: 'D', orderStatus: 'Delivered' }),
    order({ orderId: 'C', orderStatus: 'Closed' }),
    order({ orderId: 'X', orderStatus: 'Cancelled' }),
  ];
  const result = computePipeline(orders, {
    D: { deliveries: [delivery({ orderId: 'D' })] },
  });
  const pending = [...result.assignments.entries()]
    .filter(([, stage]) => ACTIVE_PIPELINE_STAGES.has(stage))
    .map(([orderId]) => orderId);
  assert.deepEqual(pending, ['P']);
});

// ---------------------------------------------------------------------------
// Missing / inconsistent related records are reported, not hidden
// ---------------------------------------------------------------------------

test('Missing related records are classified by lifecycle and reported as notes', () => {
  const cases = [
    {
      order: order({ orderId: 'PAY-NO-INV', orderStatus: 'Payment' }),
      context: {},
      bucket: 'Invoice',
      note: /without an Invoice record/,
    },
    {
      order: order({ orderId: 'DISP-NO-ROW', orderStatus: 'Dispatch' }),
      context: {},
      bucket: 'Dispatch',
      note: /without a Dispatch record/,
    },
    {
      order: order({ orderId: 'DEL-NO-DISP', orderStatus: 'Delivery' }),
      context: {},
      bucket: 'Pending Deliveries',
      note: /without a completed Dispatch record/,
    },
    {
      order: order({ orderId: 'DONE-NO-DEL', orderStatus: 'Delivered' }),
      context: {},
      bucket: 'Delivered',
      note: /without a completed Delivery record/,
    },
  ];

  for (const testCase of cases) {
    const result = classifyOrderForPipeline(testCase.order, testCase.context);
    assert.equal(result.bucket, testCase.bucket, testCase.order.orderId);
    assert.equal(result.notes.length > 0, true, testCase.order.orderId);
    assert.match(result.notes[0], testCase.note, testCase.order.orderId);
  }
});

test('Unrecognised lifecycle statuses are unresolved and reported, never guessed', () => {
  const result = computePipeline([order({ orderId: 'BAD', orderStatus: 'Frozen' })], {});
  assert.equal(result.included, 0);
  assert.equal(result.assignments.has('BAD'), false);
  assert.deepEqual(result.unresolved, [
    {
      orderId: 'BAD',
      orderStatus: 'Frozen',
      reason: 'Unrecognised lifecycle status "Frozen"',
    },
  ]);
});

// ---------------------------------------------------------------------------
// Date cohorts stay separate from activity dates
// ---------------------------------------------------------------------------

test('Invoice and payment activity use their own business dates, not parent Order Date', () => {
  const parentOrderDate = '2026-09-28';
  const invoiceDate = '2026-10-16';
  assert.equal(isDateInRange(parentOrderDate, '2026-10-01', '2026-10-31'), false);
  assert.equal(isDateInRange(invoiceDate, '2026-10-01', '2026-10-31'), true);
  assert.equal(matchesActivityDate(invoiceDate, '2026-10-01', '2026-10-31'), true);
  assert.equal(matchesActivityDate('46276-12-31', '2026-10-01', '2026-10-31'), false);
  assert.equal(matchesActivityDate(invoiceDate, null, null), true);
});

test('Pending MR metrics use Request Date and handle parent Order Date differences', () => {
  const parentOrderDate = '2026-09-28';
  const requestDate = '2026-10-16';
  const mrs = [
    mr({ mrId: 'MR-OCT', orderId: 'OCT', requestDate }),
    mr({ mrId: 'MR-SEP', orderId: 'SEP', requestDate: '2026-09-18' }),
    mr({ mrId: 'MR-DONE', orderId: 'OCT', requestDate, status: 'Completed' }),
  ];

  const octoberPending = mrs.filter(
    (row) =>
      isPendingMR(row) &&
      matchesActivityDate(row.requestDate, '2026-10-01', '2026-10-31')
  );

  assert.deepEqual(octoberPending.map((row) => row.mrId), ['MR-OCT']);
  assert.equal(isDateInRange(parentOrderDate, '2026-10-01', '2026-10-31'), false);
  assert.equal(isDateInRange(requestDate, '2026-10-01', '2026-10-31'), true);
  assert.equal(matchesActivityDate('', '2026-10-01', '2026-10-31'), false);
});

// ---------------------------------------------------------------------------
// Money, duplicates, malformed input
// ---------------------------------------------------------------------------

test('Partial payments and overpayments are handled per invoice', () => {
  const result = computeInvoiceBalances(
    [
      invoice({ invoiceId: 'INV-1', totalInvoiceAmount: 100 }),
      invoice({ invoiceId: 'INV-2', totalInvoiceAmount: 50 }),
    ],
    [
      payment({ paymentId: 'PAY-1', invoiceId: 'INV-1', paymentAmount: 40, paymentStatus: 'Verified' }),
      payment({ paymentId: 'PAY-2', invoiceId: 'INV-1', paymentAmount: 20, paymentStatus: 'Pending' }),
      payment({ paymentId: 'PAY-3', invoiceId: 'INV-2', paymentAmount: 70, paymentStatus: 'Verified' }),
    ]
  );

  const inv1 = result.invoices.find((row) => row.invoiceId === 'INV-1');
  const inv2 = result.invoices.find((row) => row.invoiceId === 'INV-2');
  assert.equal(inv1.verifiedPaidAmount, 40);
  assert.equal(inv1.outstanding, 60);
  assert.equal(inv2.verifiedPaidAmount, 70);
  assert.equal(inv2.balance, -20);
  assert.equal(inv2.outstanding, 0);
  assert.equal(inv2.overpaid, 20);
  assert.deepEqual(result.pendingInvoices.map((row) => row.invoiceId), ['INV-1']);
  assert.equal(result.totalInvoiceAmount, 150);
  assert.equal(result.outstandingTotal, 60);
  assert.equal(result.overpayments.length, 1);
  assert.equal(sumVerifiedPayments([
    payment({ paymentAmount: 40, paymentStatus: 'Verified' }),
    payment({ paymentAmount: 20, paymentStatus: 'Pending' }),
    payment({ paymentAmount: 10, paymentStatus: 'Cleared' }),
  ]), 50);
});

test('Duplicate-looking records are reported but never removed from metrics', () => {
  const invoices = [
    invoice({ invoiceId: 'INV-A', orderId: 'ORD-X', totalInvoiceAmount: 500 }),
    invoice({ invoiceId: 'INV-B', orderId: 'ORD-X', totalInvoiceAmount: 500 }),
  ];
  const balances = computeInvoiceBalances(invoices, []);
  const duplicates = findDuplicateInvoices(invoices);

  assert.equal(balances.invoices.length, 2);
  assert.equal(balances.totalInvoiceAmount, 1000);
  assert.deepEqual(duplicates, [
    { orderId: 'ORD-X', totalInvoiceAmount: 500, invoiceIds: ['INV-A', 'INV-B'] },
  ]);

  const items = [
    item({ orderItemId: 'ITEM-A', orderId: 'ORD-X', partNo: 'P1', orderedQty: 2, unitPrice: 10, totalAmount: 20 }),
    item({ orderItemId: 'ITEM-B', orderId: 'ORD-X', partNo: 'P1', orderedQty: 2, unitPrice: 10, totalAmount: 20 }),
  ];
  const itemDuplicates = findDuplicateItems(items);
  assert.equal(items.length, 2);
  assert.deepEqual(itemDuplicates[0].itemIds, ['ITEM-A', 'ITEM-B']);
});

test('Empty data and malformed dates are handled without inventing values', () => {
  const pipeline = computePipeline([], {});
  assert.equal(pipeline.included, 0);
  assert.equal(pipeline.downstreamTotal, 0);
  assert.equal(pipeline.unresolved.length, 0);
  assert.equal(pipeline.stages.Orders, 0);

  const balances = computeInvoiceBalances([], []);
  assert.equal(balances.totalInvoiceAmount, 0);
  assert.equal(balances.outstandingTotal, 0);
  assert.deepEqual(balances.pendingInvoices, []);

  assert.equal(isValidISODate('2026-10-16'), true);
  assert.equal(isValidISODate('2026-02-30'), false);
  assert.equal(isValidISODate('46276-12-31'), false);
  assert.equal(isValidISODate(''), false);
  assert.equal(matchesActivityDate('46276-12-31', null, null), true);
  assert.equal(findOrderValueMismatches([], []).length, 0);

  // Sanity: the corroboration helper behaves as expected.
  assert.equal(orderHasCompletedDelivery(order(), [delivery()]), true);
});
