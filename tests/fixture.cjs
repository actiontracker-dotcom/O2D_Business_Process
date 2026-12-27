// Isolated local server. Only load explicitly via node -r for browser tests.
const { google } = require('googleapis');
const {
  TAB_SCHEMAS: dbHeaders,
} = require('../src/lib/googleSheets/sheetConfig.js');
Object.assign(process.env, {
  GOOGLE_SHEET_ID: 'isolated',
  GOOGLE_SERVICE_ACCOUNT_EMAIL: 'fixture@example.invalid',
  GOOGLE_PRIVATE_KEY: 'fixture',
  AUTH_SECRET: require('crypto').randomUUID(),
  O2D_CREDIT_POLICY: JSON.stringify({
    D: { eligible: true, limit: 50000, days: 30 },
    C: { eligible: true, limit: 200000, days: 30 },
  }),
  O2D_SYNC_SECRET: 'local-fixture',
  RESEND_API_KEY: '',
  SENDGRID_API_KEY: '',
  EMAIL_ENABLED: 'false',
  INVENTORY_SHEET_NAME: 'Inventory',
  O2D_DISPATCH_LOCATION: 'A RAIPUR',
  SMTP_HOST: '',
  SMTP_USER: '',
  SMTP_PASS: '',
});
dbHeaders.Order_Items.push('Invoiced Qty', 'Dispatched Qty', 'Delivered Qty');
dbHeaders.Orders.push('Previous Status', 'Reconciled At', 'Reconciled By');
dbHeaders.Order_Items.push('Order to Company Status', 'Order to Company Date');
dbHeaders.Material_Requests.push('Item Availability Data');
dbHeaders.Inventory = ['Parts No', 'Description', 'A RAIPUR'];
dbHeaders.Dispatch.push('Items Detail');
const db = Object.fromEntries(
  Object.entries(dbHeaders).map(([k, v]) => [k, [v]]),
);
function add(name, values) {
  db[name].push(db[name][0].map((k) => values[k] ?? ''));
}
add('Inventory', { 'Parts No': 'P', Description: 'Fixture', 'A RAIPUR': 10 });
add('Users', {
  'User ID': 'U',
  Username: 'fixture',
  'Password Hash': 'fixture',
  'Full Name': 'Local tester',
  Email: 'fixture@example.invalid',
  Role: 'Admin',
  Status: 'Active',
  'Module Access': 'all+user',
});
add('Orders', {
  'Order ID': 'SPLIT',
  'Order Status': 'Delivery',
  'Total Order Amount': 600,
  'Customer ID': 'S',
});
add('Order_Items', {
  'Order ID': 'SPLIT',
  'Order Item ID': 'split1',
  'Part No': 'P',
  'Ordered Qty': 2,
  'Required Qty': 2,
  'Dispatched Qty': 1,
  'Invoiced Qty': 2,
  'Reserved Qty': 2,
});
add('Invoices', {
  'Order ID': 'SPLIT',
  'Invoice ID': 'INV-S',
  'Total Invoice Amount': 600,
  'Invoice Status': 'Sent',
});
add('Dispatch', {
  'Order ID': 'SPLIT',
  'Dispatch ID': 'DSP-S',
  'Dispatch Qty': 1,
  'Dispatch Status': 'Completed',
});
add('Delivery', {
  'Order ID': 'SPLIT',
  'Dispatch ID': 'DSP-S',
  'Delivery ID': 'DLV-S',
  'Delivery Status': 'Pending',
});
for (const role of ['accounts', 'invoice', 'order', 'receivables']) {
  add('Users', {
    'User ID': role,
    Username: role,
    'Password Hash': 'fixture',
    'Full Name': role,
    Email: role + '@example.invalid',
    Role: role,
    Status: 'Active',
    'Module Access': JSON.stringify([role]),
  });
}
const legacy = { 'Order ID': 'HISTORY', 'Customer ID': 'H' };
add('Orders', {
  ...legacy,
  'Order Status': 'Payment',
  'Total Order Amount': 500,
});
add('Order_Items', {
  ...legacy,
  'Order Item ID': 'old',
  'Part No': 'P',
  'Ordered Qty': 1,
  'Required Qty': 1,
  'Invoiced Qty': 1,
  'Reserved Qty': 1,
});
add('Invoices', {
  ...legacy,
  'Invoice ID': 'INV-OLD',
  'Invoice Status': 'Sent',
  'Total Invoice Amount': 500,
});
add('Payments', {
  ...legacy,
  'Payment ID': 'PAY-OLD',
  'Invoice ID': 'INV-OLD',
  'Payment Amount': 500,
  'Payment Status': 'Pending',
});
for (let i = 1; i <= 4; i++) {
  const base = { 'Order ID': 'LOCAL-' + i, 'Customer ID': 'C' };
  add('Orders', {
    ...base,
    'Order Date': new Date().toISOString().slice(0, 10),
    'Order Status': i === 1 ? 'Available' : 'Accounts',
    'Customer Name': 'Local fixture',
    'Total Order Amount': 50000,
    'Accounts Record':
      i === 1
        ? ''
        : JSON.stringify({
            status: 'Pending Verification',
            createdAt: new Date().toISOString(),
          }),
  });
  add('Order_Items', {
    ...base,
    'Order Item ID': 'IT-' + i,
    'Part No': 'P',
    Description: 'Fixture',
    'Ordered Qty': 1,
    'Required Qty': 1,
    'Reserved Qty': 1,
    'Available Qty': 1,
    'Unit Price': 50000,
    'Basic Amount': 50000,
    'Total Amount': 50000,
    'Fulfillment Type': 'Full Stock',
    'Item Status': 'Ready',
  });
}
const names = Object.keys(db);
let namedRanges = [],
  failOnce = true;
const values = (range) => db[range.replaceAll("'", '').split('!')[0]] || [];
const decode = (cell) => Object.values(cell.userEnteredValue)[0];
const spreadsheets = {
  get: async () => ({
    data: {
      sheets: names.map((title, sheetId) => ({
        properties: { title, sheetId },
      })),
      namedRanges,
    },
  }),
  values: {
    get: async ({ range }) => ({ data: { values: values(range) } }),
    batchGet: async ({ ranges }) => ({
      data: { valueRanges: ranges.map((range) => ({ values: values(range) })) },
    }),
    append: async ({ range, requestBody }) => {
      values(range).push(...requestBody.values);
      return { data: {} };
    },
    update: async () => ({ data: {} }),
    batchUpdate: async ({ requestBody }) => {
      for (const { range, values: grid } of requestBody.data) {
        const [, col, row] = range.match(/!([A-Z]+)([0-9]+)/);
        const index =
          [...col].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0) - 1;
        values(range)[Number(row) - 1][index] = grid[0][0];
      }
      return { data: {} };
    },
  },
  batchUpdate: async ({ requestBody }) => {
    if (failOnce && JSON.stringify(requestBody).includes('simulate-failure')) {
      failOnce = false;
      throw new Error('simulated outage');
    }
    for (const {
      updateCells: u,
      appendCells: a,
      addNamedRange: n,
      deleteNamedRange: d,
    } of requestBody.requests) {
      if (d) {
        if (namedRanges[0]?.namedRangeId !== d.namedRangeId)
          throw Error('conflict');
        namedRanges = [];
      }
      if (n) {
        if (namedRanges.length) throw Error('conflict');
        namedRanges = [
          { ...n.namedRange, namedRangeId: require('crypto').randomUUID() },
        ];
      }
      if (u)
        db[names[u.start.sheetId]][u.start.rowIndex][u.start.columnIndex] =
          decode(u.rows[0].values[0]);
      if (a) db[names[a.sheetId]].push(a.rows[0].values.map(decode));
    }
    return { data: {} };
  },
};
google.auth.GoogleAuth.prototype.getClient = async () => ({});
google.sheets = () => ({ spreadsheets });
if (google.sheets().spreadsheets !== spreadsheets)
  throw Error('Isolation failed');

module.exports = { db, add };
