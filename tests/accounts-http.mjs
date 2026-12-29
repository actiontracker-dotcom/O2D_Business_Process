// Run only against the local, in-memory server in fixture.cjs.
import assert from 'node:assert/strict';
import fixture from './fixture.cjs';
const url = 'http://127.0.0.1:' + process.env.FIXTURE_PORT + '/api/';
const login = await fetch(url + 'auth/login', {
  method: 'POST',
  body: JSON.stringify({ username: 'fixture', password: 'fixture' }),
});
assert.equal(login.status, 200);
const cookie = login.headers.get('set-cookie').split(';')[0];
const orderId = 'LOCAL-1';
async function request(path, body, expected = 200, method) {
  const start = performance.now();
  const res = await fetch(url + path, {
    headers: { cookie, 'content-type': 'application/json' },
    method: method || (body ? 'POST' : 'GET'),
    body: JSON.stringify(body),
  });
  const data = await res.json();
  console.log(
    path,
    body?.action || '',
    res.status,
    Math.round(performance.now() - start),
    'ms',
  );
  assert.equal(res.status, expected, data.error);
  return data;
}
const read = async () => (await request('accounts?id=' + orderId)).rows[0];
const both = (action, fields = {}) =>
  Promise.all(
    [1, 2].map(() => request('accounts', { action, orderId, ...fields })),
  );
await request('invoices', { orderId }, 400);
await both('send');
const date = new Date().toISOString().slice(0, 10);
await both('record', {
  date,
  mode: 'UPI',
  reference: 'fixture-1',
  amount: 25000,
});
const row = await read();
assert.equal(row.history.length, 1);
await both('verify', { paymentId: row.history[0]['Payment ID'] });
await request(
  'accounts',
  { action: 'approve', orderId, type: 'Immediate Payment' },
  400,
);
await both('approve', {
  type: 'Partial Payment',
  due: new Date(Date.now() + 864000000).toISOString().slice(0, 10),
  remarks: 'fixture',
});
const bills = await Promise.all(
  [1, 2].map(() => request('invoices', { orderId })),
);
assert.ok(bills[0].invoiceId && bills[0].invoiceId === bills[1].invoiceId);
await both('dispatch');
const result = await read();
assert.equal(result.stage, 'Dispatch');
assert.equal(result.balance, 25000);
assert.equal(result.history[0]['Invoice ID'], bills[0].invoiceId);
console.log('Concurrent workflow passed');

const transfer = await request(
  'dispatch/' + result.account.dispatchId,
  { action: 'move-to-delivery' },
  200,
  'PATCH',
);
assert.equal(fixture.db.Inventory[1][2], 10, 'O2D dispatch leaves Tally inventory unchanged');
fixture.db.Inventory[1][2] = 9; // Tally synchronization fixture
const deliveryId = transfer.deliveryId || transfer.data?.deliveryId;
assert.ok(deliveryId);
await request(
  'delivery/' + deliveryId,
  { updates: { 'Delivery Status': 'Completed', 'Received By': 'Fixture' } },
  200,
  'PATCH',
);
assert.equal((await read()).stage, 'Delivered');
await both('record', {
  date,
  mode: 'Cash',
  reference: 'fixture-final',
  amount: 25000,
});
await both('verify', {
  paymentId: (await read()).history.at(-1)['Payment ID'],
});
const final = await read();
assert.equal(final.stage, 'Delivered');
assert.equal(final.paymentStatus, 'Fully Paid');
assert.equal(final.balance, 0);
console.log('Delivered collection passed');

for (const [partNo, qty, expected] of [
  ['P', 1, 'Available'],
  ['OUT', 12, 'Material Required'],
]) {
  const res = await fetch(url + 'sync/quotations', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer local-fixture',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      quotationNo: 'FIX-' + partNo,
      customer: { customerName: 'Fixture ' + partNo, orderStatus: 'Won' },
      items: [{ partNo, qty, unitPrice: 50000, description: 'Fixture' }],
    }),
  });
  const j = await res.json();
  assert.equal(res.status, 200, j.error);
  const detail = (await request('orders/' + j.orderId)).data;
  assert.equal(detail.items.length, 1);
  assert.equal(detail.order.orderStatus, expected);
  if (partNo === 'P') {
    assert.equal(detail.items[0].reservedQty, 1);
    await request('accounts', { orderId: j.orderId, action: 'send' });
  } else await request('accounts', { orderId: j.orderId, action: 'send' }, 400);
  console.log('Sync verified', expected);
}

for (const [id, full] of [
  ['LOCAL-2', true],
  ['LOCAL-3', false],
]) {
  const act = (action, fields = {}) =>
    request('accounts', { orderId: id, action, ...fields });
  const readOrder = async () => (await request('accounts?id=' + id)).rows[0];
  if (full) {
    await act('record', {
      date,
      mode: 'Cash',
      reference: 'full',
      amount: 50000,
    });
    await act('verify', {
      paymentId: (await readOrder()).history[0]['Payment ID'],
    });
  }
  await act('approve', {
    type: full ? 'Immediate Payment' : 'Credit Payment',
    due: new Date(Date.now() + 864000000).toISOString().slice(0, 10),
    remarks: 'Fixture',
  });
  await request('invoices', { orderId: id });
  await act('dispatch');
  const d = await request(
    'dispatch/' + (await readOrder()).account.dispatchId,
    { action: 'move-to-delivery' },
    200,
    'PATCH',
  );
  fixture.db.Inventory[1][2] -= 1; // Tally synchronization fixture
  await request(
    'delivery/' + d.deliveryId,
    { updates: { 'Delivery Status': 'Completed', 'Received By': 'Fixture' } },
    200,
    'PATCH',
  );
  const row = await readOrder();
  assert.equal(row.stage, 'Delivered');
  assert.equal(row.paymentStatus, full ? 'Fully Paid' : 'Unpaid');
  assert.equal(row.balance, full ? 0 : 50000);
  console.log('Delivery passed', row.account.type);
}
const dashboard = await request('otd-dashboard');
const status = await request('orders?status=all');
assert.ok(
  status.data.find(
    (o) => o.orderId === orderId && o.orderStatus === 'Delivered',
  ),
);
assert.ok(
  !(await request('orders?status=active')).data.some((o) =>
    o.orderId.startsWith('LOCAL-'),
  ),
);
console.log(
  'Status and active queue checked',
  dashboard.kpis?.accounts ?? dashboard.data?.kpis?.accounts,
);

assert.equal(dashboard.kpis?.accounts ?? dashboard.data?.kpis?.accounts, 2);
const as = async (role, path, body, expected) => {
  const response = await fetch(url + 'auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: role, password: 'fixture' }),
  });
  assert.equal(response.status, 200);
  const auth = response.headers.get('set-cookie').split(';')[0];
  const result = await fetch(url + path, {
    method: body ? 'POST' : 'GET',
    headers: { cookie: auth, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(result.status, expected, role + ' ' + path);
  return result.json();
};
const fourth = 'LOCAL-4';
await as('order', 'accounts', null, 403);
await as('invoice', 'accounts', { action: 'approve', orderId: fourth }, 403);
await as('invoice', 'invoices', { orderId: fourth }, 400);
await as('order', 'invoices', { orderId: fourth }, 403);
await as('receivables', 'accounts', { action: 'record', orderId: fourth }, 403);
const failure = {
  action: 'record',
  orderId: fourth,
  date,
  mode: 'UPI',
  reference: 'simulate-failure',
  amount: 20000,
};
await as('accounts', 'accounts', failure, 503);
assert.equal(
  (await request('accounts?id=' + fourth)).rows[0].history.length,
  0,
);
await as('accounts', 'accounts', failure, 200);
const fourthRow = (await request('accounts?id=' + fourth)).rows[0];
assert.equal(fourthRow.history.length, 1);
await as(
  'invoice',
  'accounts',
  {
    action: 'verify',
    orderId: fourth,
    paymentId: fourthRow.history[0]['Payment ID'],
  },
  403,
);
console.log('Role controls and failure retry passed');
await request('payments/PAY-OLD/verify', {
  remark: 'Fixture legacy verification',
});
const legacy = (await request('orders/HISTORY?fresh=1')).data;
assert.equal(legacy.order.orderStatus, 'Dispatch');
assert.equal(legacy.invoice.invoiceId, 'INV-OLD');
assert.equal(legacy.order.accounts, null);
console.log('Legacy continuation passed');

await request(
  'delivery/DLV-S',
  { updates: { 'Delivery Status': 'Completed', 'Received By': 'Fixture' } },
  200,
  'PATCH',
);
const split = (await request('orders/SPLIT?fresh=1')).data;
assert.equal(split.order.orderStatus, 'Partially Delivered');
const partial = (await request('partial-deliver')).data.find(
  (x) => x.orderId === 'SPLIT',
);
assert.equal(partial.deliveredQuantity, 1);
assert.equal(partial.pendingDelivery, 1);
assert.match(partial.paymentStatus, /600/);
console.log('Partial delivery passed');

const { db, add } = fixture;
assert.equal(
  db.Inventory[1][2],
  7,
  'three external Tally updates follow completed dispatches',
);
const forOrder = (sheet, id) =>
  db[sheet]
    .slice(1)
    .filter((row) => row[db[sheet][0].indexOf('Order ID')] === id);
assert.equal(forOrder('Invoices', orderId).length, 1);
assert.equal(forOrder('Dispatch', orderId).length, 1);
assert.equal(forOrder('Payments', orderId).length, 2);
assert.equal(
  forOrder('Activity_Log', orderId).filter((row) =>
    row.includes('Sent to Dispatch'),
  ).length,
  1,
);
const competing = ['CREDIT-1', 'CREDIT-2'];
for (const id of competing) {
  add('Orders', {
    'Order ID': id,
    'Customer ID': 'D',
    'Order Status': 'Accounts',
    'Accounts Record': JSON.stringify({ status: 'Pending Verification' }),
    'Total Order Amount': 50000,
  });
  add('Order_Items', {
    'Order ID': id,
    'Part No': 'P',
    'Order Item ID': 'IT-' + id,
    'Ordered Qty': 1,
    'Required Qty': 1,
    'Available Qty': 1,
    'Reserved Qty': 1,
    'Total Amount': 50000,
  });
}
const responses = await Promise.all(
  competing.map((id) =>
    fetch(url + 'accounts', {
      headers: { cookie, 'content-type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        orderId: id,
        action: 'approve',
        type: 'Credit Payment',
        due: new Date(Date.now() + 864000000).toISOString().slice(0, 10),
        remarks: 'Race',
      }),
    }),
  ),
);
assert.deepEqual(responses.map((res) => res.status).sort(), [200, 200]);
console.log('Stock, audit uniqueness and concurrent credit limit passed');
