import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fixture from './fixture.cjs';
const root = 'http://127.0.0.1:' + process.env.FIXTURE_PORT;
const login = await fetch(root + '/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'fixture', password: 'fixture' }) });
assert.equal(login.status, 200);
const cookie = login.headers.get('set-cookie').split(';')[0];
async function request(path, body, expected = 200, auth = cookie) {
  const start = performance.now();
  const r = await fetch(root + path, { method: body ? 'POST' : 'GET', headers: { cookie: auth, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const json = await r.json();
  console.log(path, body?.action || '', r.status, Math.round(performance.now() - start), 'ms');
  assert.equal(r.status, expected, json.error); return json;
}
const view = async () => (await request('/api/fulfillment?orderId=HTTP-PARTIAL')).orders[0];
const command = (action, fields = {}, expected = 200) => request('/api/fulfillment', { action, orderId: 'HTTP-PARTIAL', operationId: randomUUID(), ...fields }, expected);
const rows = name => fixture.db[name].slice(1).map(cells => Object.fromEntries(fixture.db[name][0].map((header, index) => [header, cells[index]])));
await request('/api/orders/check-stock', {}, 200);
fixture.db.Inventory[1][2] = 8; // external Tally update
const refreshed = await request('/api/inventory?partNo=HP0');
assert.equal(Number(refreshed.data[0].totalQty), 8);
await request('/api/orders/check-stock', {});
assert.equal((await view()).items[0].reservedQty, 8);
fixture.db.Inventory[1][2] = 10; // external Tally replenishment
await request('/api/orders/check-stock', {});
assert.equal((await view()).items.filter(i => i.eligibleInvoiceQty === 10).length, 3);
await command('request', { mode: 'Partial', deliveryTermsConfirmed: true, items: [0, 1, 2].map(i => ({ id: 'HL' + i, qty: 10 })) });
for (const amount of [20000, 10000]) {
  const p = await command('payment', { amount, reference: randomUUID(), mode: 'UPI', date: new Date().toISOString().slice(0, 10) });
  await command('verifyPayment', { paymentId: p.paymentId });
}
await command('approve', { type: 'Immediate Payment' });
const invoiceBody = { action: 'invoice', orderId: 'HTTP-PARTIAL', operationId: randomUUID() };
const first = await request('/api/fulfillment', invoiceBody);
const replay = await request('/api/fulfillment', invoiceBody);
assert.equal(replay.invoiceId, first.invoiceId);
const lines = (await view()).invoiceItems;
const dispatch = await command('dispatch', { invoiceId: first.invoiceId, items: lines.map(i => ({ id: i['Invoice Item ID'], qty: i.Quantity, location: 'A RAIPUR' })) });
assert.equal(fixture.db.Inventory[1][2], 10, 'O2D dispatch must not edit Tally inventory');
const waiting = await request('/api/orders/check-stock', {});
assert.equal(waiting.deferred, true, 'FIFO must wait for Tally stock');
for (let i = 1; i <= 3; i++) fixture.db.Inventory[i][2] = 0; // Tally sync fixture
const dispatchItems = (await view()).dispatchItems;
const receipt = await command('receipt', { dispatchId: dispatch.dispatchId, receivedBy: 'HTTP Receiver', podNumber: 'POD-HTTP', items: dispatchItems.map(i => ({ id: i['Dispatch Item ID'], qty: i['Dispatched Qty'] })) });
await command('verifyReceipt', { deliveryId: receipt.deliveryId });
assert.equal((await view()).status, 'Partially Delivered');
// Isolated replenishment only; this fixture never connects to Google.
fixture.db.Inventory[4][2] = 10; fixture.db.Inventory[5][2] = 10;
const summary = await request('/api/orders/check-stock', {});
assert.equal(summary.failedRecords, 0);
assert.equal((await view()).items[3].eligibleInvoiceQty, 10);
await command('request', { mode: 'Partial', deliveryTermsConfirmed: true, items: [3, 4].map(i => ({ id: 'HL' + i, qty: 10 })) });
const advance = await command('payment', { amount: 20000, reference: randomUUID(), mode: 'UPI', date: new Date().toISOString().slice(0, 10) });
await command('verifyPayment', { paymentId: advance.paymentId });
await command('approve', { type: 'Immediate Payment' });
const second = await command('invoice');
const d = await command('dispatch', { invoiceId: second.invoiceId, items: (await view()).invoiceItems.filter(i => i['Invoice ID'] === second.invoiceId).map(i => ({ id: i['Invoice Item ID'], qty: i.Quantity, location: 'A RAIPUR' })) });
const r = await command('receipt', { dispatchId: d.dispatchId, receivedBy: 'HTTP Receiver', podNumber: 'POD-HTTP-2', items: (await view()).dispatchItems.filter(i => i['Dispatch ID'] === d.dispatchId).map(i => ({ id: i['Dispatch Item ID'], qty: i['Dispatched Qty'] })) });
await command('verifyReceipt', { deliveryId: r.deliveryId });
const final = await view(); assert.equal(final.status, 'Delivered'); assert.equal(final.financial.outstandingAmount, 0); assert.equal(final.financial.unbilledAmount, 0);
assert.equal(fixture.db.Orders.length, 2);
fixture.add('Orders', { 'Order ID': 'OM-ORDER', 'Customer ID': 'OM-C', 'Customer Name': 'OM PRAKASH', 'Order Status': 'Material Required', 'Total Order Amount': 5078.72 });
fixture.add('Order_Items', { 'Order ID': 'OM-ORDER', 'Order Item ID': 'OM-1', 'Part No': '0070 6002 15', UOM: 'PCS', 'Ordered Qty': 2, 'Required Qty': 2, 'Reserved Qty': 2, 'Available Qty': 2, 'Total Amount': 776.44, 'Basic Amount': 776.44 });
fixture.add('Order_Items', { 'Order ID': 'OM-ORDER', 'Order Item ID': 'OM-2', 'Part No': '0070 6002 10', UOM: 'PCS', 'Ordered Qty': 2, 'Required Qty': 2, 'Short Qty': 2, 'Total Amount': 4302.28, 'Basic Amount': 4302.28 });
fixture.add('Inventory', { 'Parts No': '0070 6002 15', 'A RAIPUR': 6 });
fixture.add('Inventory', { 'Parts No': '0070 6002 10', 'A RAIPUR': 0 });
fixture.add('Material_Requests', { 'Material Request ID': 'OM-MR', 'Order ID': 'OM-ORDER', 'Order Item ID': 'OM-2', 'Part No': '0070 6002 10', 'Required Qty': 2, 'Short Qty': 2, Status: 'Pending' });
fixture.add('Order_Items', { 'Order ID': 'UNRELATED-1', 'Order Item ID': 'UNRELATED-DUP', 'Part No': 'OTHER-1', 'Ordered Qty': 1 });
fixture.add('Order_Items', { 'Order ID': 'UNRELATED-2', 'Order Item ID': 'UNRELATED-DUP', 'Part No': 'OTHER-2', 'Ordered Qty': 1 });
assert.deepEqual((await request('/api/fulfillment?orderId=OM-ORDER')).orders[0].issues, []);
await request('/api/fulfillment', { action: 'request', orderId: 'OM-ORDER', operationId: randomUUID(), mode: 'Partial', deliveryTermsConfirmed: true, items: [{ id: 'OM-1', qty: 2 }] });
assert.equal(JSON.parse(rows('Orders').find(row => row['Order ID'] === 'OM-ORDER')['Accounts Approval Scope']).total, 776.44);
const accountsBatch = (await request('/api/accounts?id=OM-ORDER')).rows[0];
assert.equal((await request('/api/accounts')).rows.find(row => row.id === 'OM-ORDER').total, 776.44);
assert.equal(accountsBatch.account.status, 'Pending Verification');
assert.equal(accountsBatch.total, 776.44);
assert.deepEqual(accountsBatch.lines.map(line => [line['Part No'], Number(line['Ordered Qty'])]), [['0070 6002 15', 2]]);
assert.ok(fixture.db.Material_Requests.some(row => row[0] === 'OM-MR'));
await request('/api/accounts', { action: 'approve', orderId: 'OM-ORDER', operationId: randomUUID(), type: 'Credit Payment', due: '2027-01-10', remarks: 'Approved selected batch' });
assert.equal(JSON.parse(rows('Orders').find(row => row['Order ID'] === 'OM-ORDER')['Accounts Approval Scope']).status, 'Approved');
const omInvoice = await request('/api/invoices', { orderId: 'OM-ORDER', operationId: randomUUID() });
assert.equal(fixture.db.Invoices.find(row => row[0] === omInvoice.invoiceId)[fixture.db.Invoices[0].indexOf('Total Invoice Amount')], 776.44);
assert.deepEqual(rows('Invoice_Items').filter(row => row['Invoice ID'] === omInvoice.invoiceId).map(row => [row['Order Item ID'], Number(row.Quantity)]), [['OM-1', 2]]);
const omPayment = await request('/api/accounts', { action: 'record', orderId: 'OM-ORDER', invoiceId: omInvoice.invoiceId, operationId: randomUUID(), amount: 776.44, reference: 'OM-FIRST-BATCH', date: new Date().toISOString().slice(0, 10), mode: 'UPI' });
await request('/api/accounts', { action: 'verify', orderId: 'OM-ORDER', operationId: randomUUID(), paymentId: omPayment.paymentId });
assert.equal(rows('Payments').find(row => row['Payment ID'] === omPayment.paymentId)['Payment Status'], 'Verified');
const omDispatch = await request('/api/dispatch', { orderId: 'OM-ORDER', invoiceId: omInvoice.invoiceId, operationId: randomUUID() });
assert.deepEqual(rows('Dispatch_Items').filter(row => row['Dispatch ID'] === omDispatch.dispatchId).map(row => [row['Order Item ID'], Number(row['Dispatched Qty'])]), [['OM-1', 2]]);
assert.equal(fixture.db.Inventory.at(-2)[2], 6, 'O2D does not deduct Tally inventory');
const omReceipt = await request('/api/delivery', { dispatchId: omDispatch.dispatchId, receivedBy: 'OM', podNumber: 'POD-OM', operationId: randomUUID() });
assert.deepEqual(rows('Delivery_Items').filter(row => row['Delivery ID'] === omReceipt.deliveryId).map(row => [row['Order Item ID'], Number(row['Delivered Qty'])]), [['OM-1', 2]]);
const verifiedOm = await fetch(root + '/api/delivery/' + omReceipt.deliveryId, { method: 'PATCH', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ operationId: randomUUID(), updates: { 'Delivery Status': 'Completed' } }) });
assert.equal(verifiedOm.status, 200, await verifiedOm.text());
const om = (await request('/api/fulfillment?orderId=OM-ORDER')).orders[0];
assert.equal(om.items[0].deliveredQty, 2);
assert.equal(om.items[1].shortQty, 2);
assert.equal(om.materialRequests[0]['Material Request ID'], 'OM-MR');
assert.equal(om.financial.unbilledAmount, 4302.28);
fixture.db.Inventory.at(-2)[2] = 4; // Tally records the first dispatch
fixture.db.Inventory.at(-1)[2] = 2; // Tally records new warehouse material
fixture.db.Inventory[4][2] = 0; fixture.db.Inventory[5][2] = 0; // Tally records the other fixture order's dispatch
await request('/api/orders/check-stock', {});
assert.equal((await request('/api/fulfillment?orderId=OM-ORDER')).orders[0].items[1].eligibleInvoiceQty, 2);
await request('/api/fulfillment', { action: 'request', orderId: 'OM-ORDER', operationId: randomUUID(), mode: 'Partial', deliveryTermsConfirmed: true, items: [{ id: 'OM-2', qty: 2 }] });
const secondAccounts = (await request('/api/accounts?id=OM-ORDER')).rows[0];
assert.equal(secondAccounts.previous, 0, 'verified first-batch payment clears previous outstanding');
assert.ok(rows('Payments').some(row => row['Payment ID'] === omPayment.paymentId && row['Payment Status'] === 'Verified'));
await request('/api/accounts', { action: 'approve', orderId: 'OM-ORDER', operationId: randomUUID(), type: 'Credit Payment', due: '2027-01-10', remarks: 'Second batch' });
const secondOmInvoice = await request('/api/invoices', { orderId: 'OM-ORDER', operationId: randomUUID() });
assert.equal(fixture.db.Invoices.find(row => row[0] === secondOmInvoice.invoiceId)[fixture.db.Invoices[0].indexOf('Total Invoice Amount')], 4302.28);
const secondOmDispatch = await request('/api/dispatch', { orderId: 'OM-ORDER', invoiceId: secondOmInvoice.invoiceId, operationId: randomUUID() });
const secondOmReceipt = await request('/api/delivery', { dispatchId: secondOmDispatch.dispatchId, receivedBy: 'OM', podNumber: 'POD-OM-2', operationId: randomUUID() });
const secondVerified = await fetch(root + '/api/delivery/' + secondOmReceipt.deliveryId, { method: 'PATCH', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ operationId: randomUUID(), updates: { 'Delivery Status': 'Completed' } }) });
assert.equal(secondVerified.status, 200, await secondVerified.text());
assert.equal((await request('/api/fulfillment?orderId=OM-ORDER')).orders[0].status, 'Delivered');
const before = JSON.stringify(fixture.db);
for (const path of ['/api/orders', '/api/accounts', '/api/partial-deliver', '/api/fulfillment', '/api/invoices', '/api/dispatch', '/api/delivery', '/api/payments']) await request(path);
assert.equal(JSON.stringify(fixture.db), before, 'GET requests must not mutate records');
await request('/api/fulfillment', undefined, 401, '');
for (const path of ['/orders', '/accounts', '/receivables', '/invoices', '/payments', '/dispatch', '/delivery', '/partial-deliver', '/orders/status', '/inventory', '/otd-dashboard', '/admin/users']) {
  const res = await fetch(root + path, { headers: { cookie } }); assert.equal(res.status, 200, path); console.log('Route rendered', path);
}
console.log('HTTP full partial cycle, read-only GETs and route regression PASSED');
