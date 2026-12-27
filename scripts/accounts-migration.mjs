import {
  getSheetsClient,
  getConfiguredSheetId,
} from '../src/lib/googleSheets/googleSheetsClient.js';
import { ensureColumns } from '../src/lib/googleSheets/googleSheetsService.js';
const required = {
  Orders: [
    'Order ID',
    'Order Status',
    'Current Stage',
    'Updated By',
    'Updated Date',
    'Total Order Amount',
  ],
  Order_Items: [
    'Order Item ID',
    'Order ID',
    'Ordered Qty',
    'Reserved Qty',
    'Available Qty',
    'Short Qty',
    'Total Amount',
  ],
  Dispatch: ['Dispatch ID', 'Order ID', 'Invoice ID', 'Dispatch Status'],
  Invoices: ['Invoice ID', 'Order ID', 'Total Invoice Amount'],
  Invoice_Items: ['Invoice ID', 'Invoice Item ID'],
  Payments: [
    'Payment ID',
    'Invoice ID',
    'Order ID',
    'Payment Amount',
    'Payment Status',
  ],
  Activity_Log: ['Activity ID', 'Order ID', 'Action', 'Timestamp'],
};
const additions = {
  Orders: ['Accounts Record'],
  Order_Items: ['Invoiced Qty', 'Dispatched Qty', 'Delivered Qty'],
  Dispatch: ['Items Detail'],
};
try {
  const client = await getSheetsClient();
  const names = Object.keys(required);
  const result = await client.spreadsheets.values.batchGet({
    spreadsheetId: getConfiguredSheetId(),
    ranges: names.map((n) => n + '!1:1'),
  });
  const changes = [];
  for (const [index, name] of names.entries()) {
    const cols = result.data.valueRanges[index].values?.[0] || [];
    if (
      required[name].some(
        (k) => cols.indexOf(k) < 0 || cols.lastIndexOf(k) !== cols.indexOf(k),
      )
    )
      throw Error('Check required columns on ' + name);
    const missing = (additions[name] || []).filter((k) => !cols.includes(k));
    if (missing.length) changes.push([name, missing]);
  }
  console.log('Header checks passed. Proposed additions', changes);
  if (process.argv.includes('--apply')) {
    for (const [name, missing] of changes)
      console.log(await ensureColumns(name, missing));
  }
} catch (err) {
  console.error(
    err.message?.startsWith('Check required')
      ? err.message
      : 'Migration interrupted. Verify access and rerun dry run before retrying.',
  );
  process.exitCode = 1;
}
