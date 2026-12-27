import test from 'node:test';
import assert from 'node:assert/strict';

import { computeStockReconciliationPlan } from '../src/lib/orders/reservationService.js';
import {
  calculateItemArrangements,
  calculateOverallMRProgress,
} from '../src/lib/materialRequests/materialRequestsService.js';
import { LIFECYCLE, INVOICEABLE_STATUSES } from '../src/lib/orders/orderLifecycle.js';
import { buildOrderTimeline, STAGE_STATE } from '../src/lib/orders/orderTracker.js';

function inv(partNo, qty) {
  return {
    hasPartNo: true,
    partNo,
    calc: { totalQty: qty },
  };
}

function orderRow({ orderId, status = 'Order to Company', orderDate = '2026-12-25', division = 'Sales' }) {
  return {
    'Order ID': orderId,
    'Order Status': status,
    'Order Date': orderDate,
    'Division': division,
  };
}

function itemRow({
  itemId,
  orderId,
  partNo,
  description = 'Test Part',
  requiredQty,
  reservedQty = 0,
  shortQty = 0,
  itemStatus = 'Order to Company',
  otcStatus = 'Order to Company',
  fulfillmentType = 'Material Required',
  manualReservedQty = '',
}) {
  return {
    'Order Item ID': itemId,
    'Order ID': orderId,
    'Part No': partNo,
    'Description': description,
    'Required Qty': requiredQty,
    'Available Qty': reservedQty,
    'Reserved Qty': reservedQty,
    'Short Qty': shortQty,
    'Item Status': itemStatus,
    'Order to Company Status': otcStatus,
    'Fulfillment Type': fulfillmentType,
    'Manual Reserved Qty': manualReservedQty,
  };
}

function mrRow({
  mrId,
  orderId,
  partNo,
  requiredQty,
  availableQty = 0,
  shortQty,
  status = 'Pending',
  arrangingFrom = 'Bosch Vendor',
  poNumber = 'PO-2026-101',
  adminRemark = 'Urgent procurement',
  itemArrangementData = '{}',
  itemAvailabilityData = '',
}) {
  return {
    'Material Request ID': mrId,
    'Order ID': orderId,
    'Order Item ID': '',
    'Part No': partNo,
    'Required Qty': requiredQty,
    'Available Qty': availableQty,
    'Short Qty': shortQty,
    'Status': status,
    'Arranging From': arrangingFrom,
    'Arrangement Order Number': poNumber,
    'Admin Remark': adminRemark,
    'Item Arrangement Data': itemArrangementData,
    'Item Availability Data': itemAvailabilityData,
  };
}

test('Scenario A: Full Stock Received transitions Order to Company -> Available and MR -> Available', () => {
  const plan = computeStockReconciliationPlan({
    inventoryRecords: [inv('574800280', 2)],
    orderRows: [orderRow({ orderId: 'ORD-20261225-0001', status: 'Order to Company' })],
    itemRows: [
      itemRow({
        itemId: 'OI-1',
        orderId: 'ORD-20261225-0001',
        partNo: '574800280',
        description: 'HOSE ASSEMBLY',
        requiredQty: 2,
        reservedQty: 0,
        shortQty: 2,
      }),
    ],
    mrRows: [
      mrRow({
        mrId: 'MR-20261225-0001',
        orderId: 'ORD-20261225-0001',
        partNo: '574800280',
        requiredQty: 2,
        availableQty: 0,
        shortQty: 2,
        itemArrangementData: JSON.stringify({ 'OI-1': { arrangedQty: 2, remark: 'Ordered' } }),
      }),
    ],
    previousSnapshot: new Map([['574800280', 0]]),
    nowIso: '2026-12-26T00:15:00.000Z',
    user: 'Automatic Inventory Reconciliation/System',
  });

  assert.equal(plan.changedParts.length, 1);
  assert.equal(plan.changedParts[0].delta, 2);

  assert.equal(plan.mrUpdatesBatch.length, 1);
  const mrVal = plan.mrUpdatesBatch[0].values;
  assert.equal(mrVal['Required Qty'], 2);
  assert.equal(mrVal['Available Qty'], 2);
  assert.equal(mrVal['Short Qty'], 0);
  assert.equal(mrVal['Status'], 'Available');
  // Must preserve procurement fields (never overwritten in values)
  assert.equal('Arranging From' in mrVal, false);
  assert.equal('Arrangement Order Number' in mrVal, false);
  assert.equal('Admin Remark' in mrVal, false);
  assert.equal('Item Arrangement Data' in mrVal, false);

  assert.equal(plan.orderUpdates.length, 1);
  assert.equal(plan.orderUpdates[0].oldStatus, 'Order to Company');
  assert.equal(plan.orderUpdates[0].newStatus, 'Available');
  assert.equal(plan.orderUpdates[0].values['Previous Status'], 'Order to Company');
  assert.equal(plan.orderUpdates[0].values['Reconciled By'], 'Automatic Inventory Reconciliation/System');
  assert.deepEqual(plan.movedToAvailable, ['ORD-20261225-0001']);
  assert.equal(INVOICEABLE_STATUSES.has(LIFECYCLE.AVAILABLE), false);
});

test('Scenario B: Partial Stock Received updates MR to Partially Available and keeps Order as Order to Company', () => {
  const plan = computeStockReconciliationPlan({
    inventoryRecords: [inv('574800280', 5)],
    orderRows: [orderRow({ orderId: 'ORD-B', status: 'Order to Company' })],
    itemRows: [
      itemRow({
        itemId: 'OI-B1',
        orderId: 'ORD-B',
        partNo: '574800280',
        requiredQty: 10,
        reservedQty: 0,
        shortQty: 10,
      }),
    ],
    mrRows: [
      mrRow({
        mrId: 'MR-B',
        orderId: 'ORD-B',
        partNo: '574800280',
        requiredQty: 10,
        availableQty: 0,
        shortQty: 10,
      }),
    ],
  });

  assert.equal(plan.mrUpdatesBatch.length, 1);
  const mrVal = plan.mrUpdatesBatch[0].values;
  assert.equal(mrVal['Available Qty'], 5);
  assert.equal(mrVal['Short Qty'], 5);
  assert.equal(mrVal['Status'], 'Partially Available');

  assert.equal(plan.orderUpdates.length, 0);
  assert.equal(plan.orderStatusesMap['ORD-B'], 'Order to Company');
});

test('Scenario C: Multiple items where one is available and one remains short keeps Order & MR non-Available', () => {
  const plan = computeStockReconciliationPlan({
    inventoryRecords: [inv('PART-1', 2), inv('PART-2', 0)],
    orderRows: [orderRow({ orderId: 'ORD-C', status: 'Order to Company' })],
    itemRows: [
      itemRow({
        itemId: 'OI-C1',
        orderId: 'ORD-C',
        partNo: 'PART-1',
        requiredQty: 2,
        reservedQty: 0,
        shortQty: 2,
      }),
      itemRow({
        itemId: 'OI-C2',
        orderId: 'ORD-C',
        partNo: 'PART-2',
        requiredQty: 2,
        reservedQty: 0,
        shortQty: 2,
      }),
    ],
    mrRows: [
      mrRow({
        mrId: 'MR-C',
        orderId: 'ORD-C',
        partNo: 'PART-1, PART-2',
        requiredQty: 4,
        availableQty: 0,
        shortQty: 4,
      }),
    ],
  });

  const mrVal = plan.mrUpdatesBatch[0].values;
  assert.equal(mrVal['Required Qty'], 4);
  assert.equal(mrVal['Available Qty'], 2);
  assert.equal(mrVal['Short Qty'], 2);
  assert.equal(mrVal['Status'], 'Partially Available');

  const availMap = JSON.parse(mrVal['Item Availability Data']);
  assert.equal(availMap['OI-C1'].status, 'Available');
  assert.equal(availMap['OI-C2'].status, 'Pending');

  assert.equal(plan.orderStatusesMap['ORD-C'], 'Order to Company');
  assert.equal(plan.orderUpdates.length, 0);
});

test('Scenario D: FIFO prevents double allocation across multiple orders sharing same part', () => {
  const plan = computeStockReconciliationPlan({
    inventoryRecords: [inv('574800280', 5)],
    orderRows: [
      orderRow({ orderId: 'ORD-A', status: 'Order to Company', orderDate: '2026-12-20' }),
      orderRow({ orderId: 'ORD-B', status: 'Order to Company', orderDate: '2026-12-25' }),
    ],
    itemRows: [
      itemRow({ itemId: 'OI-A', orderId: 'ORD-A', partNo: '574800280', requiredQty: 3, shortQty: 3 }),
      itemRow({ itemId: 'OI-B', orderId: 'ORD-B', partNo: '574800280', requiredQty: 4, shortQty: 4 }),
    ],
    mrRows: [
      mrRow({ mrId: 'MR-A', orderId: 'ORD-A', partNo: '574800280', requiredQty: 3, shortQty: 3 }),
      mrRow({ mrId: 'MR-B', orderId: 'ORD-B', partNo: '574800280', requiredQty: 4, shortQty: 4 }),
    ],
  });

  assert.equal(plan.orderStatusesMap['ORD-A'], 'Available');
  assert.equal(plan.orderStatusesMap['ORD-B'], 'Order to Company');

  const mrA = plan.mrUpdatesBatch.find((u) => u.expectedId === 'MR-A').values;
  const mrB = plan.mrUpdatesBatch.find((u) => u.expectedId === 'MR-B').values;
  assert.deepEqual({ avail: mrA['Available Qty'], short: mrA['Short Qty'], status: mrA['Status'] }, { avail: 3, short: 0, status: 'Available' });
  assert.deepEqual({ avail: mrB['Available Qty'], short: mrB['Short Qty'], status: mrB['Status'] }, { avail: 2, short: 2, status: 'Partially Available' });
});

test('Scenario F: Repeated execution with unchanged inventory is completely idempotent', () => {
  const inventoryRecords = [inv('574800280', 2)];
  const orderRows = [orderRow({ orderId: 'ORD-F', status: 'Available' })];
  const itemRows = [
    itemRow({
      itemId: 'OI-F1',
      orderId: 'ORD-F',
      partNo: '574800280',
      requiredQty: 2,
      reservedQty: 2,
      shortQty: 0,
      itemStatus: 'Ready',
      otcStatus: '',
      fulfillmentType: 'Full Stock',
    }),
  ];
  const availJson = JSON.stringify({
    'OI-F1': { partNo: '574800280', requiredQty: 2, availableQty: 2, shortQty: 0, status: 'Available' },
  });
  const mrRows = [
    mrRow({
      mrId: 'MR-F',
      orderId: 'ORD-F',
      partNo: '574800280',
      requiredQty: 2,
      availableQty: 2,
      shortQty: 0,
      status: 'Available',
      itemAvailabilityData: availJson,
    }),
  ];

  const plan = computeStockReconciliationPlan({
    inventoryRecords,
    orderRows,
    itemRows,
    mrRows,
    previousSnapshot: new Map([['574800280', 2]]),
  });

  assert.equal(plan.changedParts.length, 0);
  assert.equal(plan.itemUpdates.length, 0);
  assert.equal(plan.orderUpdates.length, 0);
  assert.equal(plan.mrUpdatesBatch.length, 0);
  assert.equal(plan.mrRowsToCreate.length, 0);
});

test('Scenario G: Stock reduction never reverses Invoiced/Dispatched/Delivered orders', () => {
  const plan = computeStockReconciliationPlan({
    inventoryRecords: [inv('574800280', 0)],
    orderRows: [
      orderRow({ orderId: 'ORD-INV', status: 'Invoice', orderDate: '2026-12-20' }),
      orderRow({ orderId: 'ORD-DISP', status: 'Dispatch', orderDate: '2026-12-21' }),
      orderRow({ orderId: 'ORD-DEL', status: 'Delivered', orderDate: '2026-12-22' }),
    ],
    itemRows: [
      itemRow({ itemId: 'OI-I', orderId: 'ORD-INV', partNo: '574800280', requiredQty: 2, reservedQty: 2, shortQty: 0, itemStatus: 'Ready', fulfillmentType: 'Full Stock' }),
      itemRow({ itemId: 'OI-D', orderId: 'ORD-DISP', partNo: '574800280', requiredQty: 2, reservedQty: 2, shortQty: 0, itemStatus: 'Ready', fulfillmentType: 'Full Stock' }),
      itemRow({ itemId: 'OI-L', orderId: 'ORD-DEL', partNo: '574800280', requiredQty: 2, reservedQty: 2, shortQty: 0, itemStatus: 'Ready', fulfillmentType: 'Full Stock' }),
    ],
    mrRows: [],
  });

  assert.equal(plan.orderUpdates.length, 0);
  assert.equal(plan.itemUpdates.length, 0);
});

test('Arranged Qty is procurement-only and never treated as physical warehouse stock', () => {
  const enriched = calculateItemArrangements(
    [{ orderItemId: 'OI-1', partNo: '574800280', requiredQty: 2, availableQty: 0, reservedQty: 0, shortQty: 2 }],
    { 'OI-1': { arrangedQty: 2, remark: 'Ordered from company' } },
    {}
  );
  assert.equal(enriched[0].arrangedQty, 2);
  assert.equal(enriched[0].allocatedAvailableQty, 0);
  assert.equal(enriched[0].shortQty, 2);
  assert.equal(enriched[0].itemAvailabilityStatus, 'Pending');

  const progress = calculateOverallMRProgress(enriched, 'Pending', 'Order to Company');
  assert.notEqual(progress.status, 'Available');
});

test('Order History Timeline records Order to Company -> Available transition and source', () => {
  const tl = buildOrderTimeline(
    {
      orderId: 'ORD-20261225-0001',
      orderStatus: 'Available',
      previousStatus: 'Order to Company',
      reconciledAt: '2026-12-26T00:15:00.000Z',
      reconciledBy: 'Automatic Inventory Reconciliation/System',
      orderDate: '2026-12-25',
      createdDate: '2026-12-25',
    },
    [{ orderItemId: 'OI-1', partNo: '574800280', requiredQty: 2, reservedQty: 2, shortQty: 0, fulfillmentType: 'Full Stock' }],
    { activity: [] }
  );

  assert.equal(tl.currentStageKey, 'materialReady');
  const mrStage = tl.stages.find((s) => s.key === 'materialReady');
  assert.equal(mrStage.state, STAGE_STATE.CURRENT);
  assert.equal(mrStage.isoDate, '2026-12-26T00:15:00.000Z');
  assert.match(mrStage.detail, /Order to Company → Available/);
  assert.match(mrStage.detail, /Automatic Inventory Reconciliation\/System/);
});
