import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url);
const fixture = require('./fixture.cjs');
const { readTransaction, mutateFulfillment } = await import('../src/lib/fulfillment/service.js');
const { planFulfillment } = await import('../src/lib/fulfillment/commands.mjs');
const { google } = require('googleapis');
const user = { sub: 'test', role: 'Admin', moduleAccess: 'all' };
function reset() {
  for (const [name, rows] of Object.entries(fixture.db)) if (name !== 'Users') rows.splice(1);
  fixture.add('Orders', { 'Order ID': 'TX', 'Order Status': 'Available', 'Customer ID': 'C', 'Total Order Amount': 1000 });
  fixture.add('Order_Items', { 'Order ID': 'TX', 'Order Item ID': 'TX-L', 'Part No': 'P', UOM: 'PCS', 'Ordered Qty': 1, 'Reserved Qty': 1, 'Available Qty': 1, 'Basic Amount': 1000, 'Total Amount': 1000 });
  fixture.add('Inventory', { 'Parts No': 'P', 'A RAIPUR': 1 });
}
const body = () => ({ action: 'request', orderId: 'TX', mode: 'Full', operationId: randomUUID(), items: [{ id: 'TX-L', qty: 1 }] });
test('two independent transaction snapshots cannot both commit; stale batch leaves no partial rows', async () => {
  reset();
  const a = await readTransaction(), b = await readTransaction();
  const ap = planFulfillment(a.db, body(), user), bp = planFulfillment(b.db, body(), user);
  await a.commit(ap.ops);
  const before = JSON.stringify(fixture.db);
  await assert.rejects(b.commit(bp.ops), /conflict/);
  assert.equal(JSON.stringify(fixture.db), before);
});
test('lost response after successful commit is resolved by Operation ID without duplicate records', async () => {
  reset();
  const api = google.sheets().spreadsheets, original = api.batchUpdate;
  let loseResponse = true;
  api.batchUpdate = async (...args) => {
    const result = await original(...args);
    if (loseResponse) { loseResponse = false; throw Error('Lost response'); }
    return result;
  };
  try {
    const request = body();
    await assert.rejects(mutateFulfillment(request, user), /uncertain result/);
    const before = JSON.stringify(fixture.db);
    const retry = await mutateFulfillment(request, user);
    assert.equal(retry.replayed, true);
    assert.equal(JSON.stringify(fixture.db), before);
  } finally { api.batchUpdate = original; }
});
test('missing schema and unauthorized users cannot mutate', async () => {
  reset();
  const before = JSON.stringify(fixture.db);
  await assert.rejects(mutateFulfillment(body(), { sub: 'x', moduleAccess: 'inventory' }), /Access denied/);
  const header = fixture.db.Dispatch_Items[0].pop();
  await assert.rejects(mutateFulfillment(body(), user), /migration required/);
  fixture.db.Dispatch_Items[0].push(header);
  assert.equal(JSON.stringify(fixture.db), before);
});
test('replenishment updates item summaries in the same batch and the next check writes nothing', async () => {
  reset();
  const { stockOperations } = await import('../src/lib/fulfillment/stock.mjs');
  const { applyOperations } = await import('../src/lib/fulfillment/commands.mjs');
  const tx = await readTransaction();
  tx.db.Orders[0]['Fulfillment Mode'] = 'Partial';
  tx.db.Orders[0]['Order Status'] = 'Material Required';
  tx.db.Order_Items[0]['Reserved Qty'] = 0;
  tx.db.Order_Items[0]['Short Qty'] = 1;
  const first = stockOperations(tx.db, tx.headers, 'Inventory', 'test');
  const after = applyOperations(tx.db, first.ops);
  assert.equal(after.Order_Items[0]['Item Fulfillment Status'], 'Available');
  assert.equal(after.Order_Items[0]['Short Qty'], 0);
  const repeated = stockOperations(after, tx.headers, 'Inventory', 'test');
  assert.equal(repeated.ops.length, 0);
});

test('fresh Tally quantity must reflect dispatch before FIFO can allocate again', async () => {
  reset();
  const { stockOperations } = await import('../src/lib/fulfillment/stock.mjs');
  const tx = await readTransaction();
  tx.db.Order_Items[0]['Reserved Qty'] = 0;
  tx.db.Order_Items[0]['Short Qty'] = 1;
  tx.db.Dispatch_Items.push({ 'Dispatch Item ID': 'sent', 'Part No': 'P', 'Stock Location': 'A RAIPUR', 'Dispatched Qty': 1, Status: 'Completed', Remark: JSON.stringify({ tallyBefore: 1, tallyExpected: 0 }) });
  const stale = stockOperations(tx.db, tx.headers, 'Inventory', 'test');
  assert.equal(stale.deferred, true);
  assert.deepEqual(stale.ops, []);
  tx.db.Inventory[0]['A RAIPUR'] = 0;
  const fresh = stockOperations(tx.db, tx.headers, 'Inventory', 'test');
  assert.equal(fresh.deferred, undefined);
  assert.equal(fresh.plan.itemUpdates.some(update => update.values['Reserved Qty'] > 0), false);
});

test('unrelated restocked part still allocates while another dispatched part awaits Tally sync', async () => {
  reset();
  const { stockOperations } = await import('../src/lib/fulfillment/stock.mjs');
  const tx = await readTransaction();
  tx.db.Orders.push({ _index: 2, 'Order ID': 'ORD-2', 'Order Status': 'Order to Company', 'Order Date': '2026-12-30' });
  tx.db.Order_Items.push({ _index: 2, 'Order Item ID': 'IT-2', 'Order ID': 'ORD-2', 'Part No': '0108 1366 00', 'Ordered Qty': 1, 'Required Qty': 1, 'Reserved Qty': 0, 'Short Qty': 1 });
  tx.db.Inventory.push({ _index: 2, 'Parts No': '0108 1366 00', 'A RAIPUR': 2 });
  tx.db.Dispatch_Items.push({ 'Dispatch Item ID': 'sent-p', 'Part No': 'P', 'Stock Location': 'A RAIPUR', 'Dispatched Qty': 1, Status: 'Completed', Remark: JSON.stringify({ tallyBefore: 1, tallyExpected: 0 }) });
  const result = stockOperations(tx.db, tx.headers, 'Inventory', 'test');
  assert.equal(result.deferred, true);
  assert.ok(result.pendingParts.includes('p'));
  const itemUpdate = result.plan.itemUpdates.find(u => u.values['Reserved Qty'] === 1);
  assert.ok(itemUpdate, 'Expected 0108 1366 00 to be allocated immediately');
  assert.equal(itemUpdate.values['Short Qty'], 0);
  assert.equal(result.plan.itemUpdates.some(u => u.rowIndex === 0), false, 'Pending part P must not be mutated');
});

test('Inventory writes are rejected by generic and inventory services', async () => {
  reset();
  const before = JSON.stringify(fixture.db.Inventory);
  const sheets = await import('../src/lib/googleSheets/googleSheetsService.js');
  const inventory = await import('../src/lib/inventory/inventoryService.js');
  await assert.rejects(sheets.appendRows('Inventory', [{ 'Parts No': 'X' }]), /read-only/);
  await assert.rejects(sheets.updateRow('Inventory', 0, { 'A RAIPUR': 0 }), /read-only/);
  await assert.rejects(sheets.replaceSheetGrid('Inventory', [['Parts No']]), /read-only/);
  await assert.rejects(inventory.updateInventoryRecord('P', { aRaipur: 0 }), /read-only/);
  assert.equal(JSON.stringify(fixture.db.Inventory), before);
});

test('Inventory page loader and FIFO transaction see external Tally 10 to 8 change', async () => {
  reset();
  fixture.db.Inventory[1][2] = 10;
  const { loadInventory, invalidateCache } = await import('../src/lib/inventory/inventoryService.js');
  const first = await loadInventory();
  assert.equal(Number(first.records[0].aRaipur), 10);
  fixture.db.Inventory[1][2] = 8;
  invalidateCache();
  const second = await loadInventory();
  assert.equal(Number(second.records[0].aRaipur), 8);
  const tx = await readTransaction();
  assert.equal(Number(tx.db.Inventory[0]['A RAIPUR']), 8);
  const { stockOperations } = await import('../src/lib/fulfillment/stock.mjs');
  assert.equal(stockOperations(tx.db, tx.headers, 'Inventory', 'test').plan.physicalStockMap.get('p'), 8);
});

test('failed forced Inventory refresh never serves an old cached quantity', async () => {
  reset();
  const { loadInventory } = await import('../src/lib/inventory/inventoryService.js');
  await loadInventory();
  const api = google.sheets().spreadsheets.values;
  const original = api.get;
  api.get = async () => { throw new Error('Tally sheet read unavailable'); };
  try { await assert.rejects(loadInventory(), /Failed to read worksheet/); }
  finally { api.get = original; }
});

test('fresh Inventory read does not join an older in-flight read', async () => {
  reset();
  fixture.db.Inventory[1][2] = 10;
  const snapshot = structuredClone(fixture.db.Inventory);
  const { loadInventory } = await import('../src/lib/inventory/inventoryService.js');
  const api = google.sheets().spreadsheets.values;
  const original = api.get;
  let release;
  let firstCall = true;
  api.get = async args => {
    if (firstCall) { firstCall = false; return new Promise(resolve => { release = () => resolve({ data: { values: snapshot } }); }); }
    return original(args);
  };
  try {
    const oldRead = loadInventory();
    while (!release) await new Promise(resolve => setTimeout(resolve, 1));
    fixture.db.Inventory[1][2] = 8;
    assert.equal(Number((await loadInventory()).records[0].aRaipur), 8);
    release();
    assert.equal(Number((await oldRead).records[0].aRaipur), 10);
  } finally { api.get = original; }
});

test('selected 776.44 batch enters normal Accounts while 4302.28 remains in MR', async () => {
  reset();
  const { accountsView, transact } = await import('../src/lib/accounts/service.js');
  fixture.add('Orders', { 'Order ID': 'OM', 'Customer ID': 'OM-C', 'Customer Name': 'OM PRAKASH', 'Order Status': 'Material Required', 'Total Order Amount': 5078.72 });
  fixture.add('Order_Items', { 'Order ID': 'OM', 'Order Item ID': 'OM-1', 'Part No': '0070 6002 15', UOM: 'PCS', 'Ordered Qty': 2, 'Required Qty': 2, 'Reserved Qty': 2, 'Available Qty': 2, 'Total Amount': 776.44, 'Basic Amount': 776.44 });
  fixture.add('Order_Items', { 'Order ID': 'OM', 'Order Item ID': 'OM-2', 'Part No': '0070 6002 10', UOM: 'PCS', 'Ordered Qty': 2, 'Required Qty': 2, 'Short Qty': 2, 'Total Amount': 4302.28, 'Basic Amount': 4302.28 });
  fixture.add('Inventory', { 'Parts No': '0070 6002 15', 'A RAIPUR': 6 });
  fixture.add('Inventory', { 'Parts No': '0070 6002 10', 'A RAIPUR': 0 });
  fixture.add('Material_Requests', { 'Material Request ID': 'OM-MR', 'Order ID': 'OM', 'Order Item ID': 'OM-2', 'Part No': '0070 6002 10', 'Required Qty': 2, 'Short Qty': 2, Status: 'Pending' });
  const run = (action, extra = {}) => mutateFulfillment({ action, orderId: 'OM', operationId: randomUUID(), ...extra }, user);
  await run('request', { mode: 'Partial', deliveryTermsConfirmed: true, items: [{ id: 'OM-1', qty: 2 }] });
  const pending = (await accountsView(user, 'OM')).rows[0];
  assert.equal(pending.account.status, 'Pending Verification');
  assert.equal(pending.total, 776.44);
  assert.equal(pending.lines.length, 1);
  assert.equal(Number(pending.lines[0]['Ordered Qty']), 2);
  assert.equal(fixture.db.Material_Requests.length, 2);
  assert.equal((await readTransaction()).db.Orders.find(o => o['Order ID'] === 'OM')['Order Status'], 'Material Required');
  await transact({ action: 'approve', orderId: 'OM', operationId: randomUUID(), type: 'Credit Payment', due: '2027-01-10', remarks: 'Approved batch' }, user);
  assert.equal((await accountsView(user, 'OM')).rows[0].stage, 'Invoice');
  const invoice = await run('invoice');
  const tx = await readTransaction();
  const line = tx.db.Invoice_Items.find(i => i['Invoice ID'] === invoice.invoiceId);
  assert.equal(tx.db.Invoice_Items.filter(i => i['Invoice ID'] === invoice.invoiceId).length, 1);
  assert.equal(Number(line.Quantity), 2);
  assert.equal(Number(tx.db.Invoices.find(i => i['Invoice ID'] === invoice.invoiceId)['Total Invoice Amount']), 776.44);
  const sent = await run('dispatch', { invoiceId: invoice.invoiceId, items: [{ id: line['Invoice Item ID'], qty: 2, location: 'A RAIPUR' }] });
  const dispatchItem = (await readTransaction()).db.Dispatch_Items.find(i => i['Dispatch ID'] === sent.dispatchId);
  const received = await run('receipt', { dispatchId: sent.dispatchId, receivedBy: 'OM', podNumber: 'POD-OM', items: [{ id: dispatchItem['Dispatch Item ID'], qty: 2 }] });
  await run('verifyReceipt', { deliveryId: received.deliveryId });
  const final = await readTransaction();
  assert.equal(Number(final.db.Order_Items.find(i => i['Order Item ID'] === 'OM-2')['Short Qty']), 2);
  assert.equal(final.db.Material_Requests.find(m => m['Material Request ID'] === 'OM-MR')['Status'], 'Pending');
  assert.equal(Number(final.db.Inventory.find(i => i['Parts No'] === '0070 6002 15')['A RAIPUR']), 6);
});
