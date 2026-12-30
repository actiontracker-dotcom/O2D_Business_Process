import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOrderFulfillmentDetail,
  computeAverageDailyDispatch,
  computePendingDemandByPart,
  computeTopCustomersByDivision,
  computeDeliveryTimeliness,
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
