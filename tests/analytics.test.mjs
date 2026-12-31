import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOrderFulfillmentDetail,
  computeAverageDailyDispatch,
  computePendingDemandByPart,
  computeTopProductsByOrderQty,
  computeTopCustomersByDivision,
  resolveTargetPeriodRange,
  computeTargetVsAchievement,
  computeDeliveryTimeliness,
  computeOnTimeDeliverySummary,
  extractExpectedDeliveryDateRaw,
  partitionDashboardOrderBuckets,
  inclusiveDayCount,
} from '../src/lib/otdDashboard/analytics.mjs';

test('inclusiveDayCount handles same-day, multi-day and invalid ranges', () => {
  assert.equal(inclusiveDayCount('2026-12-30', '2026-12-30'), 1);
  assert.equal(inclusiveDayCount('2026-12-01', '2026-12-31'), 31);
  assert.equal(inclusiveDayCount('2026-12-31', '2026-12-01'), 0);
  assert.equal(inclusiveDayCount('', '2026-12-01'), 0);
});

test('Order Status fulfillment detail tracks quantities, progress, batch-wise delivery modes and never fabricates', () => {
  const detail = computeOrderFulfillmentDetail({
    order: { 'Order ID': 'ORD-1', 'Order Status': 'Partially Delivered', 'Fulfillment Mode': 'Partial' },
    items: [
      { 'Order Item ID': 'OI-1', 'Ordered Qty': 5, 'Invoiced Qty': 5, 'Dispatched Qty': 5, 'Delivered Qty': 3 },
      { 'Order Item ID': 'OI-2', 'Ordered Qty': 2, 'Invoiced Qty': 0, 'Dispatched Qty': 0, 'Delivered Qty': 0 },
    ],
    invoices: [
      { 'Invoice ID': 'FI-1', 'Order ID': 'ORD-1', 'Invoice Status': 'Generated', 'Total Invoice Amount': 5000, 'Accounts Approval Status': 'Approved', Remark: JSON.stringify({ approval: { status: 'Approved', type: 'Credit Payment' } }) },
    ],
    invoiceItems: [
      { 'Invoice ID': 'FI-1', 'Order Item ID': 'OI-1', Quantity: 5 },
    ],
    payments: [],
    dispatches: [
      { 'Dispatch ID': 'FD-1', 'Invoice ID': 'FI-1', 'Dispatch Date': '2026-12-28', 'Dispatch Qty': 3, 'Dispatch Status': 'Completed', Transporter: 'Bus', 'LR Number': 'LR-1', 'Vehicle Number': 'CG04A1' },
      { 'Dispatch ID': 'FD-2', 'Invoice ID': 'FI-1', 'Dispatch Date': '2026-12-29', 'Dispatch Qty': 2, 'Dispatch Status': 'Completed', Transporter: '' },
    ],
    dispatchItems: [
      { 'Dispatch ID': 'FD-1', 'Invoice ID': 'FI-1', 'Dispatched Qty': 3, Status: 'Completed' },
      { 'Dispatch ID': 'FD-2', 'Invoice ID': 'FI-1', 'Dispatched Qty': 2, Status: 'Completed' },
    ],
    deliveries: [
      { 'Delivery ID': 'FV-1', 'Dispatch ID': 'FD-1', 'Delivery Status': 'Verified', 'Delivery Date': '2026-12-30', 'Received By': 'Ravi', 'POD Number': 'POD-1' },
    ],
    deliveryItems: [
      { 'Delivery ID': 'FV-1', 'Delivered Qty': 3, 'Delivery Status': 'Verified' },
    ],
  });

  assert.equal(detail.totalOrderedQty, 7);
  assert.equal(detail.totalInvoicedQty, 5);
  assert.equal(detail.totalDispatchedQty, 5);
  assert.equal(detail.totalDeliveredQty, 3);
  assert.equal(detail.remainingDispatchQty, 2);
  assert.equal(detail.deliveryProgressPct, 43);
  assert.equal(detail.actualDeliveryMode, 'Bus');
  assert.equal(detail.dispatchBatches.length, 2);
  assert.equal(detail.dispatchBatches[0].deliveryMode, 'Bus');
  assert.equal(detail.dispatchBatches[1].deliveryMode, ''); // never fabricated
  assert.equal(detail.isPendingDispatchOrder, false); // FI-1 all 5 qty dispatched
});

test('Pending Dispatch respects Immediate, Credit, and Partial payment approval rules', () => {
  // Immediate payment unpaid -> NOT eligible
  const immUnpaid = computeOrderFulfillmentDetail({
    order: { 'Order ID': 'O-IMM-0', 'Order Status': 'Dispatch', 'Fulfillment Mode': 'Full' },
    items: [{ 'Order Item ID': 'I1', 'Ordered Qty': 2 }],
    invoices: [{ 'Invoice ID': 'FI-1', 'Order ID': 'O-IMM-0', 'Invoice Status': 'Generated', 'Total Invoice Amount': 1000, 'Accounts Approval Status': 'Approved', Remark: JSON.stringify({ approval: { status: 'Approved', type: 'Immediate Payment' } }) }],
    invoiceItems: [{ 'Invoice ID': 'FI-1', Quantity: 2 }],
    payments: [],
  });
  assert.equal(immUnpaid.isPendingDispatchOrder, false);

  // Immediate payment verified paid -> eligible
  const immPaid = computeOrderFulfillmentDetail({
    order: { 'Order ID': 'O-IMM-1', 'Order Status': 'Dispatch', 'Fulfillment Mode': 'Full' },
    items: [{ 'Order Item ID': 'I1', 'Ordered Qty': 2 }],
    invoices: [{ 'Invoice ID': 'FI-2', 'Order ID': 'O-IMM-1', 'Invoice Status': 'Generated', 'Total Invoice Amount': 1000, 'Accounts Approval Status': 'Approved', Remark: JSON.stringify({ approval: { status: 'Approved', type: 'Immediate Payment' } }) }],
    invoiceItems: [{ 'Invoice ID': 'FI-2', Quantity: 2 }],
    payments: [{ 'Invoice ID': 'FI-2', 'Payment Status': 'Verified', 'Payment Amount': 1000 }],
  });
  assert.equal(immPaid.isPendingDispatchOrder, true);

  // Credit approved with 0 paid -> eligible
  const credit = computeOrderFulfillmentDetail({
    order: { 'Order ID': 'O-CR', 'Order Status': 'Dispatch', 'Fulfillment Mode': 'Full' },
    items: [{ 'Order Item ID': 'I1', 'Ordered Qty': 2 }],
    invoices: [{ 'Invoice ID': 'FI-3', 'Order ID': 'O-CR', 'Invoice Status': 'Generated', 'Total Invoice Amount': 1000, 'Accounts Approval Status': 'Approved', Remark: JSON.stringify({ approval: { status: 'Approved', type: 'Credit Payment' } }) }],
    invoiceItems: [{ 'Invoice ID': 'FI-3', Quantity: 2 }],
    payments: [],
  });
  assert.equal(credit.isPendingDispatchOrder, true);

  // Partial payment with pending unverified receipt -> blocked
  const partialPending = computeOrderFulfillmentDetail({
    order: { 'Order ID': 'O-PP', 'Order Status': 'Dispatch', 'Fulfillment Mode': 'Partial' },
    items: [{ 'Order Item ID': 'I1', 'Ordered Qty': 2 }],
    invoices: [{ 'Invoice ID': 'FI-4', 'Order ID': 'O-PP', 'Invoice Status': 'Generated', 'Total Invoice Amount': 1000, 'Accounts Approval Status': 'Approved', Remark: JSON.stringify({ approval: { status: 'Approved', type: 'Partial Payment' } }) }],
    invoiceItems: [{ 'Invoice ID': 'FI-4', Quantity: 2 }],
    payments: [
      { 'Invoice ID': 'FI-4', 'Payment Status': 'Verified', 'Payment Amount': 400 },
      { 'Invoice ID': 'FI-4', 'Payment Status': 'Pending', 'Payment Amount': 600 },
    ],
  });
  assert.equal(partialPending.isPendingDispatchOrder, false);

  // Partial payment with verified partial receipt only -> eligible
  const partialOk = computeOrderFulfillmentDetail({
    order: { 'Order ID': 'O-PP-OK', 'Order Status': 'Dispatch', 'Fulfillment Mode': 'Partial' },
    items: [{ 'Order Item ID': 'I1', 'Ordered Qty': 2 }],
    invoices: [{ 'Invoice ID': 'FI-5', 'Order ID': 'O-PP-OK', 'Invoice Status': 'Generated', 'Total Invoice Amount': 1000, 'Accounts Approval Status': 'Approved', Remark: JSON.stringify({ approval: { status: 'Approved', type: 'Partial Payment' } }) }],
    invoiceItems: [{ 'Invoice ID': 'FI-5', Quantity: 2 }],
    payments: [{ 'Invoice ID': 'FI-5', 'Payment Status': 'Verified', 'Payment Amount': 400 }],
  });
  assert.equal(partialOk.isPendingDispatchOrder, true);

  // Current Invoice Order: approved scope awaiting invoice generation
  const awaitingInv = computeOrderFulfillmentDetail({
    order: { 'Order ID': 'O-INV', 'Order Status': 'Invoice', 'Fulfillment Mode': 'Partial', 'Accounts Approval Scope': JSON.stringify({ status: 'Approved', mode: 'Partial', items: [{ id: 'I1', qty: 1 }] }) },
    items: [{ 'Order Item ID': 'I1', 'Ordered Qty': 2 }],
  });
  assert.equal(awaitingInv.isCurrentInvoiceOrder, true);
});

test('computeAverageDailyDispatch uses actual dispatch dates, excludes cancelled/reversed, handles same-day', () => {
  const ordersById = new Map([
    ['O1', { orderId: 'O1', orderStatus: 'Delivery' }],
    ['O2', { orderId: 'O2', orderStatus: 'Cancelled' }],
    ['O3', { orderId: 'O3', orderStatus: 'Delivered' }],
  ]);
  const dispatches = [
    { dispatchId: 'D1', orderId: 'O1', dispatchDate: '2026-12-30', dispatchQty: 6, dispatchStatus: 'Completed' },
    { dispatchId: 'D2', orderId: 'O1', dispatchDate: '2026-12-30', dispatchQty: 4, dispatchStatus: 'Completed' },
    { dispatchId: 'D3', orderId: 'O2', dispatchDate: '2026-12-30', dispatchQty: 100, dispatchStatus: 'Completed' }, // cancelled order
    { dispatchId: 'D4', orderId: 'O3', dispatchDate: '2026-12-30', dispatchQty: 50, dispatchStatus: 'Reversed' },
    { dispatchId: 'D5', orderId: 'O3', dispatchDate: '2026-12-28', dispatchQty: 10, dispatchStatus: 'Completed' },
  ];

  // Same-day range (Today)
  const sameDay = computeAverageDailyDispatch({ dispatches, ordersById, dateFrom: '2026-12-30', dateTo: '2026-12-30' });
  assert.equal(sameDay.totalDispatchedQty, 10);
  assert.equal(sameDay.totalDays, 1);
  assert.equal(sameDay.averageDailyDispatch, 10);
  assert.equal(sameDay.uniqueDispatchedOrderCount, 1);

  // 3-day inclusive range (Dec 28 - Dec 30)
  const threeDays = computeAverageDailyDispatch({ dispatches, ordersById, dateFrom: '2026-12-28', dateTo: '2026-12-30' });
  assert.equal(threeDays.totalDispatchedQty, 20);
  assert.equal(threeDays.totalDays, 3);
  assert.equal(threeDays.averageDailyDispatch, 6.67);
  assert.equal(threeDays.uniqueDispatchedOrderCount, 2);

  // Empty range
  const empty = computeAverageDailyDispatch({ dispatches, ordersById, dateFrom: '2026-01-01', dateTo: '2026-01-05' });
  assert.equal(empty.totalDispatchedQty, 0);
  assert.equal(empty.averageDailyDispatch, 0);
  assert.equal(empty.totalDays, 5);
});

test('computePendingDemandByPart aggregates parts across customers, reduces for partial invoices, excludes cancelled and paid', () => {
  const orders = [
    { orderId: 'O1', customerId: 'C1', customerName: 'Alpha', division: 'PTS', orderStatus: 'Material Required', totalOrderAmount: 5000 },
    { orderId: 'O2', customerId: 'C2', customerName: 'Beta', division: 'MRS', orderStatus: 'Available', totalOrderAmount: 3000 },
    { orderId: 'O3', customerId: 'C3', customerName: 'Gamma', division: 'PTS', orderStatus: 'Cancelled', totalOrderAmount: 9000 },
    { orderId: 'O4', customerId: 'C4', customerName: 'Delta', division: 'PTS', orderStatus: 'Invoice', totalOrderAmount: 2000 },
  ];
  const items = [
    { orderItemId: 'I1', orderId: 'O1', partNo: '0108 1366 00', description: 'Spring Pin', orderedQty: 5, shortQty: 2 },
    { orderItemId: 'I2', orderId: 'O2', partNo: '0108136600', description: 'Spring Pin', orderedQty: 3, shortQty: 0 },
    { orderItemId: 'I3', orderId: 'O3', partNo: '0108 1366 00', description: 'Spring Pin', orderedQty: 100, shortQty: 100 }, // cancelled
    { orderItemId: 'I4', orderId: 'O4', partNo: '0108 1366 00', description: 'Spring Pin', orderedQty: 4, shortQty: 0 }, // fully paid
  ];
  const invoices = [
    { invoiceId: 'FI-1', orderId: 'O1', invoiceStatus: 'Generated', totalInvoiceAmount: 2000 },
  ];
  const invoiceItems = [
    { invoiceId: 'FI-1', orderItemId: 'I1', quantity: 2 }, // partial invoice: 5 - 2 = 3 pending
  ];
  const payments = [
    { orderId: 'O4', paymentStatus: 'Verified', paymentAmount: 2000 },
  ];

  const demand = computePendingDemandByPart({ orders, items, invoices, invoiceItems, payments });
  assert.equal(demand.totalParts, 1);
  assert.equal(demand.allParts[0].pendingQty, 6); // 3 from O1 + 3 from O2
  assert.equal(demand.allParts[0].uniqueOrderCount, 2);
  assert.equal(demand.allParts[0].uniqueCustomerCount, 2);
});

test('computeTopCustomersByDivision dynamically discovers divisions, deduplicates Order IDs and caps at top 10', () => {
  const orders = [
    // Duplicate order row (should NOT double-count!)
    { orderId: 'O1', customerId: 'C1', customerName: 'Cust A', division: 'PTS', orderStatus: 'Delivered', totalOrderAmount: 10000 },
    { orderId: 'O1', customerId: 'C1', customerName: 'Cust A', division: 'PTS', orderStatus: 'Delivered', totalOrderAmount: 10000 },
    { orderId: 'O2', customerId: 'C1', customerName: 'Cust A', division: 'PTS', orderStatus: 'Invoice', totalOrderAmount: 5000 },
    { orderId: 'O3', customerId: 'C2', customerName: 'Cust B', division: 'PTS', orderStatus: 'Cancelled', totalOrderAmount: 99999 },
    // Custom dynamic division (not hardcoded)
    { orderId: 'O4', customerId: 'C3', customerName: 'Cust C', division: 'SOLAR', orderStatus: 'Available', totalOrderAmount: 7500 },
  ];
  // Add 12 customers in MRS to confirm top-10 capping
  for (let i = 1; i <= 12; i++) {
    orders.push({
      orderId: `M-${i}`,
      customerId: `MC-${i}`,
      customerName: `MRS Cust ${i}`,
      division: 'MRS',
      orderStatus: 'Delivered',
      totalOrderAmount: i * 1000,
    });
  }

  const result = computeTopCustomersByDivision(orders);
  const pts = result.find((d) => d.division === 'PTS');
  assert.ok(pts);
  assert.equal(pts.customers.length, 1);
  assert.equal(pts.customers[0].totalOrderValue, 15000);
  assert.equal(pts.customers[0].uniqueOrderCount, 2);

  const mrs = result.find((d) => d.division === 'MRS');
  assert.equal(mrs.totalCustomers, 12);
  assert.equal(mrs.customers.length, 10);
  assert.equal(mrs.customers[0].totalOrderValue, 12000);
  assert.equal(mrs.customers[9].totalOrderValue, 3000);

  const solar = result.find((d) => d.division === 'SOLAR');
  assert.ok(solar);
  assert.equal(solar.divisionTotalValue, 7500);
});

test('computeDeliveryTimeliness classifies Early, On Time, Late, Overdue, Due Today, On Track, Missing and Cancelled accurately', () => {
  const onTime = computeDeliveryTimeliness({
    orderStatus: 'Delivered',
    expectedDeliveryDate: '2026-12-30',
    actualDeliveryDate: '2026-12-30',
    today: '2026-12-30',
  });
  assert.equal(onTime.status, 'On Time');
  assert.equal(onTime.category, 'onTime');
  assert.equal(onTime.daysVariance, 0);

  const early = computeDeliveryTimeliness({
    orderStatus: 'Delivered',
    expectedDeliveryDate: '2026-12-30',
    actualDeliveryDate: '2026-12-27',
    today: '2026-12-30',
  });
  assert.equal(early.status, 'Early');
  assert.equal(early.category, 'early');
  assert.equal(early.label, '3 days Early');
  assert.equal(early.daysVariance, -3);

  const late = computeDeliveryTimeliness({
    orderStatus: 'Delivered',
    expectedDeliveryDate: '2026-12-25',
    actualDeliveryDate: '2026-12-29',
    today: '2026-12-30',
  });
  assert.equal(late.status, 'Late');
  assert.equal(late.category, 'late');
  assert.equal(late.label, '4 days Late');
  assert.equal(late.daysVariance, 4);

  const overdue = computeDeliveryTimeliness({
    orderStatus: 'Delivery',
    expectedDeliveryDate: '2026-12-28',
    today: '2026-12-30',
  });
  assert.equal(overdue.status, 'Overdue');
  assert.equal(overdue.category, 'late');
  assert.equal(overdue.label, 'Overdue by 2 days');

  const dueToday = computeDeliveryTimeliness({
    orderStatus: 'Dispatch',
    expectedDeliveryDate: '2026-12-30',
    today: '2026-12-30',
  });
  assert.equal(dueToday.status, 'Due Today');
  assert.equal(dueToday.category, 'onTrack');

  const onTrack = computeDeliveryTimeliness({
    orderStatus: 'Available',
    expectedDeliveryDate: '2027-01-04',
    today: '2026-12-30',
  });
  assert.equal(onTrack.status, 'On Track');
  assert.equal(onTrack.category, 'onTrack');
  assert.equal(onTrack.label, '5 days left');

  const missing = computeDeliveryTimeliness({
    orderStatus: 'Delivered',
    expectedDeliveryDate: '',
    actualDeliveryDate: '2026-12-30',
  });
  assert.equal(missing.status, 'No Expected Date');
  assert.equal(missing.category, 'missing');

  const cancelled = computeDeliveryTimeliness({
    orderStatus: 'Cancelled',
    expectedDeliveryDate: '2026-12-30',
  });
  assert.equal(cancelled.status, 'Cancelled');
  assert.equal(cancelled.category, 'cancelled');
});

test('extractExpectedDeliveryDateRaw and computeOnTimeDeliverySummary calculate On-Time % accurately', () => {
  assert.equal(extractExpectedDeliveryDateRaw({ '  expected delivery date ': '2026-12-05' }), '2026-12-05');
  assert.equal(extractExpectedDeliveryDateRaw({ 'Order Date': '2026-12-01' }), '');

  // Example: ordered on 1st, expected 5th; delivered on 4th (Early) and 5th (On Time) count; 6th is Late
  const summary = computeOnTimeDeliverySummary([
    computeDeliveryTimeliness({ orderStatus: 'Delivered', expectedDeliveryDate: '2026-12-05', actualDeliveryDate: '2026-12-04' }),
    computeDeliveryTimeliness({ orderStatus: 'Delivered', expectedDeliveryDate: '2026-12-05', actualDeliveryDate: '2026-12-05' }),
    computeDeliveryTimeliness({ orderStatus: 'Delivered', expectedDeliveryDate: '2026-12-05', actualDeliveryDate: '2026-12-06' }),
    computeDeliveryTimeliness({ orderStatus: 'Delivered', expectedDeliveryDate: '', actualDeliveryDate: '2026-12-05' }),
    computeDeliveryTimeliness({ orderStatus: 'Cancelled', expectedDeliveryDate: '2026-12-05' }),
  ]);
  assert.equal(summary.earlyCount, 1);
  assert.equal(summary.onTimeCount, 1);
  assert.equal(summary.onTimeOrEarlyCount, 2);
  assert.equal(summary.lateCount, 1);
  assert.equal(summary.eligibleDeliveredCount, 3);
  assert.equal(summary.onTimeDeliveryPct, 66.67);
  assert.equal(summary.missingExpectedDateCount, 1);

  const empty = computeOnTimeDeliverySummary([]);
  assert.equal(empty.onTimeDeliveryPct, null);
});

test('Transporter JSON serialization stores all 3 values and parses legacy plain text', async () => {
  const { parseTransporter, serializeTransporter } = await import('../src/lib/dispatch/transportMeta.mjs');
  const encoded = serializeTransporter({ name: 'V-Trans', payBy: 'Deepsikha', amount: '650.5' });
  assert.deepEqual(JSON.parse(encoded), { name: 'V-Trans', payBy: 'Deepsikha', amount: 650.5 });
  assert.deepEqual(parseTransporter(encoded), { name: 'V-Trans', payBy: 'Deepsikha', amount: 650.5 });
  assert.deepEqual(parseTransporter('Blue Dart'), { name: 'Blue Dart', payBy: '', amount: null });
  assert.equal(serializeTransporter({ name: '', payBy: '', amount: '' }), '');

  const detail = computeOrderFulfillmentDetail({
    order: { 'Order ID': 'ORD-TR-1', 'Order Status': 'Partially Delivered' },
    items: [{ 'Order Item ID': 'OI-1', 'Ordered Qty': 5 }],
    dispatches: [
      {
        'Dispatch ID': 'FD-TR-1',
        'Dispatch Date': '2026-12-29',
        'Dispatch Qty': 3,
        'Dispatch Status': 'Completed',
        Transporter: encoded,
        'LR Number': 'LR-101',
        'Vehicle Number': 'CG04AB1234',
        'Dispatch Address': 'Raipur Hub',
      },
      {
        'Dispatch ID': 'FD-TR-2',
        'Dispatch Date': '2026-12-30',
        'Dispatch Qty': 2,
        'Dispatch Status': 'Completed',
        Transporter: serializeTransporter({ name: 'Blue Dart', payBy: 'Customer', amount: 250 }),
      },
    ],
  });
  assert.equal(detail.actualDeliveryMode, 'V-Trans, Blue Dart');
  assert.equal(detail.transportPayBySummary, 'Deepsikha, Customer');
  assert.equal(detail.totalTransportAmount, 900.5);
  assert.equal(detail.dispatchBatches[0].transporterName, 'V-Trans');
  assert.equal(detail.dispatchBatches[0].transportPayBy, 'Deepsikha');
  assert.equal(detail.dispatchBatches[0].transportAmount, 650.5);
  assert.equal(detail.dispatchBatches[0].dispatchAddress, 'Raipur Hub');
  assert.equal(detail.dispatchBatches[1].transportPayBy, 'Customer');
  assert.equal(detail.dispatchBatches[1].transportAmount, 250);
});

test('computeTopProductsByOrderQty aggregates parts, deduplicates items, excludes cancelled and caps top 10', () => {
  const orders = [
    { orderId: 'O1', customerId: 'C1', customerName: 'Alpha', division: 'PTS', orderStatus: 'Delivered' },
    { orderId: 'O2', customerId: 'C2', customerName: 'Beta', division: 'MRS', orderStatus: 'Invoice' },
    { orderId: 'O3', customerId: 'C3', customerName: 'Gamma', division: 'PTS', orderStatus: 'Cancelled' },
  ];
  const items = [
    { orderItemId: 'I1', orderId: 'O1', partNo: '0108 1366 00', description: 'Spring Pin', orderedQty: 6, totalAmount: 600 },
    // Duplicate item ID (should NOT double-count)
    { orderItemId: 'I1', orderId: 'O1', partNo: '0108 1366 00', description: 'Spring Pin', orderedQty: 6, totalAmount: 600 },
    // Whitespace variation of same part number
    { orderItemId: 'I2', orderId: 'O2', partNo: '0108136600', description: 'Spring Pin', orderedQty: 4, totalAmount: 400 },
    // Cancelled order item (excluded)
    { orderItemId: 'I3', orderId: 'O3', partNo: '0108 1366 00', description: 'Spring Pin', orderedQty: 99, totalAmount: 9900 },
  ];
  // Add 11 extra distinct parts to verify Top 10 cap
  for (let i = 1; i <= 11; i++) {
    items.push({
      orderItemId: `IX-${i}`,
      orderId: 'O1',
      partNo: `P-${String(i).padStart(2, '0')}`,
      description: `Part ${i}`,
      orderedQty: i,
      totalAmount: i * 10,
    });
  }

  const res = computeTopProductsByOrderQty({ orders, items });
  assert.equal(res.totalProducts, 12);
  assert.equal(res.topProducts.length, 10);
  assert.equal(res.topProducts[0].partNo, 'P-11');
  assert.equal(res.topProducts[0].totalOrderQty, 11);
  assert.equal(res.topProducts[1].partNo, '0108 1366 00');
  assert.equal(res.topProducts[1].totalOrderQty, 10); // 6 + 4, no dup, no cancelled
  assert.equal(res.topProducts[1].uniqueOrderCount, 2);
  assert.equal(res.topProducts[1].uniqueCustomerCount, 2);
  assert.equal(res.topProducts[1].totalItemValue, 1000);
  assert.equal(res.totalOrderedQty, 10 + 66);

  const empty = computeTopProductsByOrderQty({ orders: [], items: [] });
  assert.equal(empty.totalProducts, 0);
  assert.equal(empty.topProducts.length, 0);
  assert.equal(empty.totalOrderedQty, 0);
});

test('resolveTargetPeriodRange handles Day, Month (leap year), Year and Custom inclusive ranges', () => {
  const day = resolveTargetPeriodRange({ mode: 'day', date: '2026-12-30' });
  assert.equal(day.valid, true);
  assert.equal(day.dateFrom, '2026-12-30');
  assert.equal(day.dateTo, '2026-12-30');

  const dec = resolveTargetPeriodRange({ mode: 'month', month: 12, year: 2026 });
  assert.equal(dec.valid, true);
  assert.equal(dec.dateFrom, '2026-12-01');
  assert.equal(dec.dateTo, '2026-12-31');

  const febLeap = resolveTargetPeriodRange({ mode: 'month', month: 2, year: 2024 });
  assert.equal(febLeap.dateFrom, '2024-02-01');
  assert.equal(febLeap.dateTo, '2024-02-29');

  const yr = resolveTargetPeriodRange({ mode: 'year', year: 2026 });
  assert.equal(yr.dateFrom, '2026-01-01');
  assert.equal(yr.dateTo, '2026-12-31');

  const sameDayCustom = resolveTargetPeriodRange({ mode: 'custom', from: '2026-12-15', to: '2026-12-15' });
  assert.equal(sameDayCustom.valid, true);
  assert.equal(sameDayCustom.dateFrom, '2026-12-15');
  assert.equal(sameDayCustom.dateTo, '2026-12-15');

  const invalidCustom = resolveTargetPeriodRange({ mode: 'custom', from: '2026-12-20', to: '2026-12-10' });
  assert.equal(invalidCustom.valid, false);
  assert.match(invalidCustom.error, /after/i);
});

test('computeTargetVsAchievement verifies <100%, =100%, >100%, divisions, cancelled exclusion, deduplication & invalid targets', () => {
  const sampleOrders = [
    // PTS Dec 2026: 7,50,000 total (across multiple stages & duplicate row)
    { orderId: 'O1', division: 'PTS', orderDate: '2026-12-01', orderStatus: 'Delivered', totalOrderAmount: 300000 },
    { orderId: 'O1', division: 'PTS', orderDate: '2026-12-01', orderStatus: 'Delivered', totalOrderAmount: 300000 }, // duplicate!
    { orderId: 'O2', division: 'PTS', orderDate: '2026-12-15', orderStatus: 'Material Required', totalOrderAmount: 250000 },
    { orderId: 'O3', division: 'PTS', orderDate: '2026-12-31', orderStatus: 'Partially Delivered', totalOrderAmount: 200000 },
    // Cancelled PTS order (excluded!)
    { orderId: 'O4', division: 'PTS', orderDate: '2026-12-10', orderStatus: 'Cancelled', totalOrderAmount: 999999 },
    // Other divisions in Dec 2026
    { orderId: 'O5', division: 'MRS', orderDate: '2026-12-05', orderStatus: 'Invoice', totalOrderAmount: 400000 },
    { orderId: 'O6', division: 'CHS', orderDate: '2026-12-12', orderStatus: 'Available', totalOrderAmount: 100000 },
    { orderId: 'O7', division: 'RDT', orderDate: '2026-12-20', orderStatus: 'Order to Company', totalOrderAmount: 50000 },
    // Outside Dec 2026 (Nov 30)
    { orderId: 'O8', division: 'PTS', orderDate: '2026-11-30', orderStatus: 'Delivered', totalOrderAmount: 500000 },
  ];

  // Prompt example 1: PTS Dec 2026, Target 10L, Achieved 7.5L -> 75%, Remaining 2.5L (25%), Target Pending
  const pending = computeTargetVsAchievement({
    orders: sampleOrders,
    division: 'PTS',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    targetAmount: '1000000',
  });
  assert.equal(pending.achievedAmount, 750000);
  assert.equal(pending.uniqueOrderCount, 3);
  assert.equal(pending.remainingTarget, 250000);
  assert.equal(pending.achievementPct, 75);
  assert.equal(pending.remainingPct, 25);
  assert.equal(pending.excessAchievement, 0);
  assert.equal(pending.status, 'Target Pending');

  // Exact 100%
  const exact = computeTargetVsAchievement({
    orders: sampleOrders,
    division: 'PTS',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    targetAmount: 750000,
  });
  assert.equal(exact.achievementPct, 100);
  assert.equal(exact.remainingTarget, 0);
  assert.equal(exact.remainingPct, 0);
  assert.equal(exact.excessAchievement, 0);
  assert.equal(exact.status, 'Target Achieved');

  // Prompt example 2: Exceeds target (>100% NOT capped!)
  const exceededOrders = [
    ...sampleOrders,
    { orderId: 'O9', division: 'PTS', orderDate: '2026-12-28', orderStatus: 'Dispatch', totalOrderAmount: 450000 },
  ];
  const exceeded = computeTargetVsAchievement({
    orders: exceededOrders,
    division: 'PTS',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    targetAmount: 1000000,
  });
  assert.equal(exceeded.achievedAmount, 1200000);
  assert.equal(exceeded.achievementPct, 120);
  assert.equal(exceeded.remainingTarget, 0);
  assert.equal(exceeded.remainingPct, 0);
  assert.equal(exceeded.excessAchievement, 200000);
  assert.equal(exceeded.status, 'Target Achieved');

  // All Divisions combined (7.5L + 4L + 1L + 0.5L = 13L)
  const allDiv = computeTargetVsAchievement({
    orders: sampleOrders,
    division: 'All Divisions',
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    targetAmount: 1000000,
  });
  assert.equal(allDiv.achievedAmount, 1300000);
  assert.equal(allDiv.uniqueOrderCount, 6);
  assert.equal(allDiv.achievementPct, 130);

  // Each individual division check
  assert.equal(computeTargetVsAchievement({ orders: sampleOrders, division: 'MRS', dateFrom: '2026-12-01', dateTo: '2026-12-31', targetAmount: 500000 }).achievedAmount, 400000);
  assert.equal(computeTargetVsAchievement({ orders: sampleOrders, division: 'CHS', dateFrom: '2026-12-01', dateTo: '2026-12-31', targetAmount: 500000 }).achievedAmount, 100000);
  assert.equal(computeTargetVsAchievement({ orders: sampleOrders, division: 'RDT', dateFrom: '2026-12-01', dateTo: '2026-12-31', targetAmount: 500000 }).achievedAmount, 50000);

  // Empty, zero, negative, and invalid target inputs (never divide by zero / NaN)
  for (const bad of ['', '0', 0, -5000, 'abc']) {
    const res = computeTargetVsAchievement({ orders: sampleOrders, division: 'PTS', dateFrom: '2026-12-01', dateTo: '2026-12-31', targetAmount: bad });
    assert.equal(res.hasValidTarget, false);
    assert.equal(res.achievementPct, 0);
    assert.equal(Number.isFinite(res.achievementPct), true);
    assert.equal(res.status, 'Target Not Set');
  }
});

test('partitionDashboardOrderBuckets enforces mutually exclusive equations and excludes Accounts-pending from Total Invoice', () => {
  const orders = [
    // Delivered (legacy approved)
    { orderId: 'O-DEL1', orderStatus: 'Delivered', accounts: { status: 'Approved' } },
    // Delivered via partial fulfillment (empty legacy accounts record, active invoices)
    { orderId: 'O-DEL2', orderStatus: 'Delivered', accounts: {} },
    // Accounts pending with shortage -> MUST stay in Material Required, NOT Total Invoice
    { orderId: 'O-ACCT-MR', orderStatus: 'Accounts', accounts: { status: 'Pending Verification' } },
    // Accounts pending with ready stock -> MUST stay in Available, NOT Total Invoice
    { orderId: 'O-ACCT-AV', orderStatus: 'Accounts', accounts: { status: 'Pending Verification' } },
    // Accounts On Hold with ready stock -> MUST stay in Available, NOT Total Invoice
    { orderId: 'O-HOLD-AV', orderStatus: 'Accounts', accounts: { status: 'On Hold' } },
    // Accounts approved in Invoice queue (no PDF invoice yet) -> Total Invoice + Invoiced (Pending Dispatch)
    { orderId: 'O-INV1', orderStatus: 'Invoice', accounts: { status: 'Approved' } },
    // Accounts approved with invoice generated but NOT sent to dispatch -> Total Invoice + Invoiced (Pending Dispatch)
    { orderId: 'O-INV2', orderStatus: 'Invoice', accounts: { status: 'Approved' } },
    // Sent to Dispatch (Dispatch status Pending) -> Total Invoice + Dispatch & Delivery (Dispatch), NOT double-counted
    { orderId: 'O-DSP1', orderStatus: 'Dispatch', accounts: { status: 'Approved' } },
    // Delivery pending -> Total Invoice + Dispatch & Delivery (Delivery)
    { orderId: 'O-DLV1', orderStatus: 'Delivery', accounts: { status: 'Approved' } },
    // Material Required pre-invoice
    { orderId: 'O-MR1', orderStatus: 'Material Required', accounts: {} },
    // Available pre-invoice
    { orderId: 'O-AV1', orderStatus: 'Processing', accounts: {} },
    // Closed & Cancelled
    { orderId: 'O-CLS', orderStatus: 'Closed', accounts: {} },
    { orderId: 'O-CAN', orderStatus: 'Cancelled', accounts: {} },
  ];

  const itemsByOrder = new Map([
    ['O-ACCT-MR', [{ shortQty: 2 }]],
    ['O-ACCT-AV', [{ shortQty: 0 }]],
    ['O-HOLD-AV', [{ shortQty: 0 }]],
    ['O-MR1', [{ shortQty: 1 }]],
    ['O-AV1', [{ shortQty: 0 }]],
  ]);
  const activeInvoicesByOrder = new Map([
    ['O-DEL1', [{}]],
    ['O-DEL2', [{}, {}]],
    ['O-INV2', [{}]],
    ['O-DSP1', [{}]],
    ['O-DLV1', [{}]],
  ]);
  const activeDispatchesByOrder = new Map([
    ['O-DEL1', [{}]],
    ['O-DEL2', [{}, {}]],
    ['O-DSP1', [{}]],
    ['O-DLV1', [{}]],
  ]);
  const activeDeliveriesByOrder = new Map([
    ['O-DEL1', [{}]],
    ['O-DEL2', [{}, {}]],
    ['O-DLV1', [{}]],
  ]);

  const b = partitionDashboardOrderBuckets({
    orders,
    itemsByOrder,
    activeInvoicesByOrder,
    activeDispatchesByOrder,
    activeDeliveriesByOrder,
  });

  // Exact bucket counts
  assert.equal(b.totalInvoicedOrders.length, 6);
  assert.equal(b.materialAvailableNotInvoicedOrders.length, 3); // O-AV1 + O-ACCT-AV + O-HOLD-AV
  assert.equal(b.materialRequiredNotInvoicedOrders.length, 2);  // O-MR1 + O-ACCT-MR
  assert.equal(b.accountsInAvailableCount, 2);
  assert.equal(b.accountsInMRCount, 1);
  assert.equal(b.invoicedPendingDispatchOrders.length, 2);      // O-INV1 + O-INV2
  assert.equal(b.dispatchDeliveryOrders.length, 2);             // O-DSP1 + O-DLV1
  assert.equal(b.dispatchDeliveryDispatchCount, 1);
  assert.equal(b.dispatchDeliveryDeliveryCount, 1);
  assert.equal(b.deliveredOrders.length, 2);                      // O-DEL1 + O-DEL2
  assert.equal(b.closedOrders.length, 1);
  assert.equal(b.cancelledOrders.length, 1);

  // Equation 1: Total Orders = Total Invoice + Available + Material Required + Closed + Cancelled
  assert.equal(
    b.totalInvoicedOrders.length +
      b.materialAvailableNotInvoicedOrders.length +
      b.materialRequiredNotInvoicedOrders.length +
      b.closedOrders.length +
      b.cancelledOrders.length,
    orders.length
  );

  // Equation 2: Total Invoice = Invoiced (Pending Dispatch) + Dispatch & Delivery + Delivered
  assert.equal(
    b.invoicedPendingDispatchOrders.length +
      b.dispatchDeliveryOrders.length +
      b.deliveredOrders.length,
    b.totalInvoicedOrders.length
  );

  // No Accounts-pending order inside Total Invoice
  const invIds = new Set(b.totalInvoicedOrders.map((o) => o.orderId));
  assert.equal(invIds.has('O-ACCT-MR'), false);
  assert.equal(invIds.has('O-ACCT-AV'), false);
  assert.equal(invIds.has('O-HOLD-AV'), false);
});
