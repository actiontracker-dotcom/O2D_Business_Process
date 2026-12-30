import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { planFulfillment, applyOperations } from '../src/lib/fulfillment/commands.mjs';
import { fulfillmentView } from '../src/lib/fulfillment/model.mjs';
import { schemaPreview } from '../src/lib/fulfillment/schema.mjs';
import { TAB_SCHEMAS } from '../src/lib/googleSheets/sheetConfig.js';
import { computeStockReconciliationPlan } from '../src/lib/orders/reservationService.js';
import { generateId } from '../src/lib/ids.js';

const user = { sub: 'tester', role: 'Admin', moduleAccess: 'all' };
const now = '2026-12-28T12:00:00Z';
function fixture(count = 5, qty = 10, available = 3) {
  let db = Object.fromEntries(Object.keys(TAB_SCHEMAS).map(k => [k, []]));
  db.Orders = [{ _index: 1, 'Order ID': 'ORD-001', 'Customer ID': 'C', 'Customer Name': 'HARSH MINERALS', 'Order Date': '2026-12-01', 'Order Status': 'Material Required', 'Total Order Amount': count * qty * 1000 }];
  db.Order_Items = Array.from({ length: count }, (_, i) => ({ _index: i + 1, __rowIndex: i, 'Order Item ID': `L${i}`, 'Order ID': 'ORD-001', 'Part No': `P${i}`, UOM: 'PCS', 'Ordered Qty': qty, 'Required Qty': qty, 'Reserved Qty': i < available ? qty : 0, 'Available Qty': i < available ? qty : 0, 'Short Qty': i < available ? 0 : qty, 'Unit Price': 1000, 'Basic Amount': qty * 1000, 'GST Amount': 0, 'Total Amount': qty * 1000 }));
  db.Inventory = db.Order_Items.map((l, i) => ({ _index: i + 1, 'Parts No': l['Part No'], 'A RAIPUR': i < available ? qty : 0 }));
  const options = { now, policies: { C: { eligible: true, limit: 100000, days: 30 } } };
  function run(action, fields = {}, who = user) {
    const body = { action, orderId: 'ORD-001', operationId: randomUUID(), ...fields };
    const plan = planFulfillment(db, body, who, options);
    db = applyOperations(db, plan.ops);
    return { ...plan.result, body, ops: plan.ops };
  }
  function stock() {
    const plan = computeStockReconciliationPlan({ inventoryRecords: db.Inventory.map(i => ({ partNo: i['Parts No'], hasPartNo: true, calc: { totalQty: i['A RAIPUR'] } })), orderRows: db.Orders.map(o => ({ ...o, __rowIndex: o._index - 1 })), itemRows: db.Order_Items.map(o => ({ ...o, __rowIndex: o._index - 1 })), mrRows: db.Material_Requests, nowIso: now });
    const ops = [...plan.itemUpdates.map(u => ({ sheet: 'Order_Items', index: u.rowIndex + 1, values: u.values })), ...plan.orderUpdates.map(u => ({ sheet: 'Orders', index: u.rowIndex + 1, values: u.values })), ...plan.mrRowsToCreate.map(r => ({ sheet: 'Material_Requests', values: { ...r.row, 'Material Request ID': randomUUID() } }))];
    db = applyOperations(db, ops); return plan;
  }
  const view = () => fulfillmentView(db, 'ORD-001');
  function bill(items, type = 'Credit Payment', mode = 'Partial') {
    run('request', { mode, deliveryTermsConfirmed: true, items });
    if (type === 'Immediate Payment') pay(undefined, JSON.parse(db.Orders[0]['Accounts Approval Scope']).total);
    run('approve', { type, due: '2027-01-10' });
    return run('invoice').invoiceId;
  }
  function pay(invoiceId, amount) {
    const p = run('payment', { invoiceId, amount, reference: randomUUID(), mode: 'UPI', date: '2026-12-28' });
    run('verifyPayment', { paymentId: p.paymentId }); return p;
  }
  function dispatch(invoiceId, amount) {
    return run('dispatch', { invoiceId, items: view().invoiceItems.filter(i => i['Invoice ID'] === invoiceId).map(i => ({ id: i['Invoice Item ID'], qty: amount || i.Quantity, location: 'A RAIPUR' })) });
  }
  function receive(dispatchId, amount) {
    const receipt = run('receipt', { dispatchId, receivedBy: 'Receiver', podNumber: 'POD', items: view().dispatchItems.filter(i => i['Dispatch ID'] === dispatchId).map(i => ({ id: i['Dispatch Item ID'], qty: amount || i['Dispatched Qty'] })) });
    run('verifyReceipt', { deliveryId: receipt.deliveryId }); return receipt;
  }
  return { run, stock, view, bill, pay, dispatch, receive, get db() { return db; } };
}

test('unrelated duplicate order item IDs do not block this order, linked collisions still block', () => {
  const f = fixture(2, 2, 1);
  f.db.Order_Items.push({ ...f.db.Order_Items[0], _index: 100, 'Order ID': 'OTHER-1', 'Order Item ID': 'DUP' });
  f.db.Order_Items.push({ ...f.db.Order_Items[0], _index: 101, 'Order ID': 'OTHER-2', 'Order Item ID': 'DUP' });
  assert.equal(f.view().issues.length, 0);
  f.run('request', { mode: 'Partial', deliveryTermsConfirmed: true, items: [{ id: 'L0', qty: 2 }] });
  f.db.Order_Items.push({ ...f.db.Order_Items[0], _index: 102, 'Order ID': 'OTHER-3', 'Order Item ID': 'L0' });
  assert.match(f.view().issues.join('; '), /Order_Items: duplicate transaction identifiers/);
});

test('concurrent order item creation receives distinct IDs without a sheet sequence read', async () => {
  const ids = await Promise.all(Array.from({ length: 100 }, () => generateId('Order_Items', [])));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(id => /^ITEM-\d{8}-[0-9a-f-]{36}$/.test(id)));
});

test('30 + 20 quantities use one master order, separate approvals/invoices and final verified delivery', () => {
  const f = fixture(); f.stock();
  assert.equal(f.db.Material_Requests.length, 1);
  f.run('request', { mode: 'Partial', deliveryTermsConfirmed: true, items: [0, 1, 2].map(i => ({ id: `L${i}`, qty: 10 })) });
  f.pay(undefined, 20000);
  assert.equal(f.view().financial.outstandingAmount, 0);
  assert.equal(f.view().financial.advanceAmount, 20000);
  assert.throws(() => f.run('approve', { type: 'Immediate Payment' }), /Verified payment/);
  f.pay(undefined, 10000);
  f.run('approve', { type: 'Immediate Payment' });
  const i1 = f.run('invoice').invoiceId;
  assert.equal(f.view().financial.unbilledAmount, 20000);
  assert.equal(f.view().financial.receivedAmount, 30000);
  assert.equal(f.view().financial.advanceAmount, 0);
  const d1 = f.dispatch(i1); f.receive(d1.dispatchId);
  assert.equal(f.db.Orders[0]['Order Status'], 'Partially Delivered');
  assert.equal(f.db.Inventory[0]['A RAIPUR'], 10);
  assert.equal(f.view().items[0].reservedQty, 0);
  assert.throws(() => f.run('invoice'), /fresh Accounts/);
  f.db.Inventory[3]['A RAIPUR'] = 10; f.db.Inventory[4]['A RAIPUR'] = 10;
  f.stock();
  assert.equal(f.db.Orders[0]['Order Status'], 'Partially Delivered');
  assert.equal(f.db.Order_Items[0]['Reserved Qty'], 0);
  assert.equal(f.db.Order_Items[3]['Reserved Qty'], 10);
  const i2 = f.bill([3, 4].map(i => ({ id: `L${i}`, qty: 10 })));
  f.pay(i2, 20000); const d2 = f.dispatch(i2); f.receive(d2.dispatchId);
  assert.equal(f.db.Orders.length, 1);
  assert.equal(f.db.Invoices.length, 2);
  assert.equal(f.db.Orders[0]['Total Order Amount'], 50000);
  assert.equal(f.db.Orders[0]['Order Status'], 'Delivered');
  assert.deepEqual(f.view().issues, []);
  assert.equal(f.view().financial.outstandingAmount, 0);
  assert.equal(f.view().financial.unbilledAmount, 0);
});

test('full order regression, multiple dispatches, receipt 8 of 10, payment and receipt idempotency', () => {
  const f = fixture(1, 20, 1), i = f.bill([{ id: 'L0', qty: 20 }], 'Credit Payment', 'Full');
  const p = f.pay(i, 20000);
  assert.equal(f.run('payment', p.body).ops.length, 0);
  const d1 = f.dispatch(i, 10);
  const r = f.run('receipt', { dispatchId: d1.dispatchId, receivedBy: 'Receiver', podNumber: 'POD', items: [{ id: f.db.Dispatch_Items[0]['Dispatch Item ID'], qty: 8 }] });
  assert.equal(f.view().items[0].deliveredQty, 0);
  f.run('verifyReceipt', { deliveryId: r.deliveryId });
  assert.equal(f.view().items[0].inTransitQty, 2);
  assert.throws(() => f.run('receipt', { ...r.body, operationId: randomUUID() }), /unavailable/);
  f.receive(d1.dispatchId, 2);
  const d2 = f.dispatch(i, 10); f.receive(d2.dispatchId);
  assert.equal(f.view().status, 'Delivered');
  assert.equal(f.db.Inventory[0]['A RAIPUR'], 20);
  assert.equal(f.run('dispatch', d1.body).ops.length, 0);
});

test('exact duplicate part lines, decimal quantities, rounding and additional charges reconcile', () => {
  const f = fixture(2, 1.5, 2);
  f.db.Order_Items[1]['Part No'] = 'P0'; f.db.Inventory.splice(1); f.db.Inventory[0]['A RAIPUR'] = 3;
  f.db.Orders[0]['Total Order Amount'] += 0.01;
  const a = f.bill([{ id: 'L0', qty: 0.5 }, { id: 'L1', qty: 1.5 }]);
  f.pay(a, f.view().invoices[0]['Total Invoice Amount']);
  const d = f.dispatch(a); f.receive(d.dispatchId);
  assert.equal(f.view().items[0].deliveredQty, 0.5);
  assert.equal(f.view().items[1].deliveredQty, 1.5);
  const b = f.bill([{ id: 'L0', qty: 1 }]);
  f.pay(b, f.view().invoices[1]['Total Invoice Amount']);
  const e = f.dispatch(b); f.receive(e.dispatchId);
  assert.equal(f.view().financial.invoicedAmount, 3000.01);
  assert.equal(f.view().status, 'Delivered');
});

test('invalid quantities, duplicate lines, unavailable stock, permissions and operation reuse fail closed', () => {
  const f = fixture();
  for (const items of [[{ id: 'L0', qty: -1 }], [{ id: 'L0', qty: 11 }], [{ id: 'L4', qty: 1 }], [{ id: 'missing', qty: 1 }], [{ id: 'L0', qty: 1 }, { id: 'L0', qty: 1 }]])
    assert.throws(() => f.run('request', { mode: 'Partial', items, deliveryTermsConfirmed: true }));
  assert.throws(() => f.run('request', { mode: 'Full', items: [{ id: 'L0', qty: 1 }] }), /all remaining/);
  assert.throws(() => f.run('request', {}, { sub: 'x', moduleAccess: 'inventory' }), /Access denied/);
  const r = f.run('request', { mode: 'Partial', items: [{ id: 'L0', qty: 10 }], deliveryTermsConfirmed: true });
  assert.throws(() => f.run('request', { ...r.body, mode: 'Full' }), /Operation ID/);
  assert.throws(() => f.run('approve', { type: 'Credit Payment', due: '2026-12-01' }), /due date/);
});

test('cancel invoice releases unused reservation; dispatch reversal restores exactly once; delivery never deducts', () => {
  const f = fixture(1, 10, 1), id = f.bill([{ id: 'L0', qty: 10 }], 'Credit Payment');
  const d = f.dispatch(id);
  assert.throws(() => f.run('cancelInvoice', { invoiceId: id, reason: 'test' }), /Reverse dispatch/);
  const reversal = f.run('reverseDispatch', { dispatchId: d.dispatchId, reason: 'Not collected by carrier' });
  assert.equal(f.db.Inventory[0]['A RAIPUR'], 10);
  f.run('reverseDispatch', reversal.body);
  assert.equal(f.db.Inventory[0]['A RAIPUR'], 10);
  f.run('cancelInvoice', { invoiceId: id, reason: 'Cancelled' });
  assert.equal(f.db.Order_Items[0]['Reserved Qty'], 0);
  assert.equal(f.db.Inventory[0]['A RAIPUR'], 10);
});

test('legacy ambiguity is reported without inventing quantities or modifying data', () => {
  const f = fixture(2, 1, 2);
  f.db.Order_Items[1]['Part No'] = 'P0';
  f.db.Invoices.push({ 'Invoice ID': 'OLD', 'Order ID': 'ORD-001', 'Invoice Status': 'Sent', 'Total Invoice Amount': 1000 });
  f.db.Invoice_Items.push({ 'Invoice Item ID': 'OLD-L', 'Invoice ID': 'OLD', 'Part No': 'P0', UOM: 'PCS', Quantity: 1 });
  const before = JSON.stringify(f.db);
  assert.ok(f.view().issues.some(i => /ambiguous/.test(i)));
  assert.equal(JSON.stringify(f.db), before);
  assert.throws(() => f.run('request', {}), /Reconciliation/);
});

test('schema gate detects missing and duplicate headers and supports all 16 required tables', () => {
  assert.equal(Object.keys(TAB_SCHEMAS).length, 16);
  assert.equal(schemaPreview(TAB_SCHEMAS).ready, true);
  assert.equal(schemaPreview({ ...TAB_SCHEMAS, Delivery_Items: undefined }).ready, false);
  assert.equal(schemaPreview({ ...TAB_SCHEMAS, Orders: [...TAB_SCHEMAS.Orders, 'Operation ID', 'Operation ID'] }).ready, false);
});

test('managed stock protects commitments, preserves manual allocations and is idempotent after partial dispatch', () => {
  const f = fixture(1, 10, 1), id = f.bill([{ id: 'L0', qty: 5 }], 'Credit Payment');
  f.stock();
  assert.equal(f.db.Order_Items[0]['Reserved Qty'], 10);
  f.dispatch(id, 5); f.stock();
  assert.equal(f.db.Order_Items[0]['Reserved Qty'], 5);
  assert.equal(f.stock().itemUpdates.length, 0);
  f.db.Inventory[0]['A RAIPUR'] = 0;
  const id2 = f.bill([{ id: 'L0', qty: 5 }], 'Immediate Payment');
  assert.ok(id2);
  assert.throws(() => f.stock(), /Committed stock shortage/);
});

test('manual release preserves invoiced stock, and held scopes can resume without losing advances', () => {
  const f = fixture(1, 10, 1);
  f.run('request', { mode: 'Partial', deliveryTermsConfirmed: true, items: [{ id: 'L0', qty: 5 }] });
  f.pay(undefined, 5000);
  f.run('hold', { reason: 'Review address' });
  f.run('resume');
  f.run('approve', { type: 'Immediate Payment' });
  f.run('invoice');
  assert.throws(() => f.run('releaseReservation', { items: [{ id: 'L0', qty: 6 }], reason: 'Remove override' }), /unavailable/);
  f.run('releaseReservation', { items: [{ id: 'L0', qty: 5 }], reason: 'Remove override' });
  assert.equal(f.view().items[0].reservedQty, 5);
  assert.equal(f.db.Inventory[0]['A RAIPUR'], 10);
  assert.equal(f.view().financial.receivedAmount, 5000);
});

test('different UOM lines must each be delivered; dashboard keeps partial orders active', async () => {
  const { classifyOrderForPipeline } = await import('../src/lib/otdDashboard/otdMetrics.mjs');
  assert.equal(classifyOrderForPipeline({ orderStatus: 'Partially Delivered', fulfillmentMode: 'Partial' }, { deliveries: [{ deliveryStatus: 'Completed' }] }).bucket, 'Delivery');
  const f = fixture(2, 1, 2); f.db.Order_Items[1].UOM = 'KG';
  const i = f.bill([{ id: 'L0', qty: 1 }]); const d = f.dispatch(i); f.receive(d.dispatchId);
  assert.equal(f.view().status, 'Partially Delivered');
  assert.equal(f.view().items[1].pendingDeliveryQty, 1);
});

test('scoped approve accepts inline partial payment, validates due date, and links payment on invoice', () => {
  const f = fixture(1, 2, 1);
  f.run('request', { mode: 'Partial', deliveryTermsConfirmed: true, items: [{ id: 'L0', qty: 2 }] });
  assert.throws(() => f.run('approve', { type: 'Partial Payment', amount: 1000, reference: 'UTR-1', mode: 'UPI', date: '2026-12-28' }), /due date/);
  assert.throws(() => f.run('approve', { type: 'Partial Payment', amount: 2000, reference: 'UTR-FULL', mode: 'UPI', date: '2026-12-28', due: '2027-01-10' }), /Verified payment/);
  f.run('approve', { type: 'Partial Payment', amount: 1000, reference: 'UTR-1', mode: 'UPI', date: '2026-12-28', due: '2027-01-10', reason: 'Half advance' });
  const scope = JSON.parse(f.db.Orders[0]['Accounts Approval Scope']);
  assert.equal(scope.status, 'Approved');
  assert.equal(scope.type, 'Partial Payment');
  assert.equal(scope.creditAmount, 1000);
  assert.equal(f.db.Payments.length, 1);
  assert.equal(f.db.Payments[0]['Payment Status'], 'Verified');
  assert.equal(f.db.Payments[0]['Transaction Reference'], 'UTR-1');
  const invId = f.run('invoice').invoiceId;
  assert.equal(f.db.Payments[0]['Invoice ID'], invId);
  assert.equal(f.view().financial.receivedAmount, 1000);
  assert.equal(f.view().financial.outstandingAmount, 1000);
});
