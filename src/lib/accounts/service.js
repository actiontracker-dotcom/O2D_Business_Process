import {
  getSheetsClient,
  getConfiguredSheetId,
} from '../googleSheets/googleSheetsClient.js';
import {
  readSheet,
  getRows,
  appendRow,
  updateRow,
  ensureSheetExists,
  invalidateAllSheetsCache,
} from '../googleSheets/googleSheetsService.js';
import { SHEET_NAMES, TAB_SCHEMAS } from '../googleSheets/sheetConfig.js';
import {
  parseText,
  parseNumberOrZero,
  parseIntSafe,
  normalizeExcelDate,
} from '../googleSheets/sheetHelpers.js';
import { stockReservationMutex } from '../utils/mutex.js';
import { records, plan, check } from './rules.mjs';
import { hasModuleAccess } from '../permissions.js';

const versionName = 'O2D_Accounts_Revision';
const tables = ['Orders', 'Order_Items', 'Invoices', 'Payments'];
const cell = (value) => ({
  userEnteredValue:
    typeof value === 'number'
      ? { numberValue: value }
      : { stringValue: String(value ?? '') },
});
export function requestsFor(ops, headers, ids, version) {
  // Replacing this named range makes competing batches based on the same
  // revision conflict, even across workers. Never retry a stale batch.
  const requests = version
    ? [{ deleteNamedRange: { namedRangeId: version.namedRangeId } }]
    : [];
  requests.push({
    addNamedRange: {
      namedRange: {
        name: versionName,
        range: {
          sheetId: ids.Orders,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: 1,
        },
      },
    },
  });
  for (const { sheet, index, values } of ops) {
    check(sheet !== (process.env.INVENTORY_SHEET_NAME || 'Inventory') && sheet !== 'Inventory', 'Inventory is read-only');
    const sheetId = ids[sheet],
      cols = headers[sheet];
    for (const [key, value] of Object.entries(values)) {
      const columnIndex = cols.indexOf(key);
      check(
        columnIndex >= 0 && cols.lastIndexOf(key) === columnIndex,
        'Check header ' + sheet + ' / ' + key,
      );
      if (index != null)
        requests.push({
          updateCells: {
            start: { sheetId, rowIndex: index, columnIndex },
            rows: [{ values: [cell(value)] }],
            fields: 'userEnteredValue',
          },
        });
    }
    if (index == null)
      requests.push({
        appendCells: {
          sheetId,
          rows: [{ values: cols.map((k) => cell(values[k])) }],
          fields: 'userEnteredValue',
        },
      });
  }
  return requests;
}
async function read(write = false, detail = false, stock = false) {
  const spreadsheetId = getConfiguredSheetId(),
    api = (await getSheetsClient()).spreadsheets;
  const meta = write
    ? (
        await api.get({
          spreadsheetId,
          fields:
            'sheets(properties(sheetId,title)),namedRanges(namedRangeId,name)',
        })
      ).data
    : {};
  const ranges = [
    ...tables,
    ...(write
      ? [
          'Activity_Log!1:1',
          'Invoice_Items!1:1',
          stock ? 'Dispatch' : 'Dispatch!1:1',
        ]
      : []),
    ...(detail ? ['Customers'] : []),
    ...(stock ? [process.env.INVENTORY_SHEET_NAME || 'Inventory'] : []),
  ];
  const { data } = await api.values.batchGet({
    spreadsheetId,
    ranges,
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'FORMATTED_STRING',
  });
  const headers = {},
    db = {};
  data.valueRanges.forEach(({ values }, i) => {
    const name = ranges[i].split('!')[0];
    const [cols, ...body] = values || [];
    check(cols, 'Missing headers in ' + name);
    headers[name] = cols;
    db[name] = body.map((row, j) => ({
      ...Object.fromEntries(cols.map((k, n) => [k, row[n] ?? ''])),
      _index: j + 1,
    }));
  });
  check(
    headers.Orders.includes('Accounts Record'),
    'Run the Accounts migration first',
  );
  const rows = records(db);
  return {
    rows,
    db,
    async commit(ops) {
      const ids = Object.fromEntries(
        meta.sheets.map(({ properties: p }) => [p.title, p.sheetId]),
      );
      const version = meta.namedRanges?.find((n) => n.name === versionName);
      const requests = requestsFor(ops, headers, ids, version);
      try {
        await api.batchUpdate(
          { spreadsheetId, requestBody: { requests } },
          { retry: false },
        );
      } finally {
        invalidateAllSheetsCache();
      }
    },
  };
}
export function transact(body, user) {
  return transactAccounts(body, user);
}

async function transactAccounts(body, user) {
  const { readTransaction, mutateFulfillment } = await import('../fulfillment/service.js');
  const order = (await readTransaction(['Orders'])).db.Orders.find(r => r['Order ID'] === body.orderId);
  const scope = order?.['Accounts Approval Scope'] ? JSON.parse(order['Accounts Approval Scope']) : null;
  if (order?.['Fulfillment Mode'] && scope) {
    if (body.action === 'send') {
      const { fulfillmentView } = await import('../fulfillment/model.mjs');
      const tx = await readTransaction();
      const view = fulfillmentView(tx.db, body.orderId);
      const eligibleItems = view.items
        .filter((i) => i.eligibleInvoiceQty > 0)
        .map((i) => ({ id: i.orderItemId, qty: i.eligibleInvoiceQty }));
      check(eligibleItems.length > 0, 'No available uninvoiced items remain to send to Accounts.');
      const isPartial = order['Fulfillment Mode'] === 'Partial' || scope.mode === 'Partial';
      return mutateFulfillment({
        action: 'request',
        orderId: body.orderId,
        operationId: body.operationId || crypto.randomUUID(),
        mode: isPartial ? 'Partial' : 'Full',
        deliveryTermsConfirmed: isPartial ? true : Boolean(scope.deliveryTermsConfirmed),
        items: eligibleItems,
      }, user);
    }
    const actions = { record: 'payment', verify: 'verifyPayment', reverse: 'cancelPayment' };
    const action = actions[body.action] || body.action;
    check(['payment', 'verifyPayment', 'cancelPayment', 'approve', 'hold', 'reject', 'resume'].includes(action), 'Unsupported scoped Accounts action');
    const amount = body.amount === '' || body.amount == null ? undefined : Number(body.amount);
    return mutateFulfillment({ action, orderId: body.orderId, operationId: body.operationId || crypto.randomUUID(), type: body.type, due: body.due, reason: body.remarks, amount, reference: body.reference, date: body.date, mode: body.mode, paymentId: body.paymentId, invoiceId: body.invoiceId }, user);
  }
  return stockReservationMutex.runExclusive(async () => {
    const { rows, commit } = await read(true);
    const ops = plan(rows, body, user);
    if (ops.length) await commit(ops);
    const targetRow = rows.find((r) => r.id === body.orderId);
    const previous = targetRow?.account;
    const bill = ops.find((o) => o.sheet === 'Invoices')?.values;

    // Trigger department-entry notifications for legacy non-scoped Orders after successful commit
    if (ops.length && targetRow && ['send', 'approve'].includes(body.action)) {
      try {
        const { triggerEmailNotification, EMAIL_EVENTS } = await import('../email/emailService.js');
        const actor = user?.fullName || user?.username || user?.sub || 'System';
        const order = targetRow.order || {};
        const itemsOverride = (targetRow.lines || []).map((i) => ({
          partNo: i['Part No'],
          description: i.Description,
          uom: i.UOM,
          qty: Number(i['Ordered Qty'] || i['Required Qty'] || 0),
          unitPrice: Number(i['Unit Price'] || 0),
          totalAmount: Number(i['Total Amount'] || 0),
        }));
        const baseRecord = {
          orderId: body.orderId,
          orderNumber: order['Order Number'] || order['Customer PO No'] || body.orderId,
          customerName: order['Customer Name'] || '',
          division: order['Division'] || '',
          orderDate: order['Order Date'] || '',
          totalOrderAmount: Number(targetRow.total || order['Total Order Amount'] || 0),
          updatedBy: actor,
        };
        if (body.action === 'send') {
          await triggerEmailNotification({
            event: EMAIL_EVENTS.ACCOUNTS_READY,
            orderId: body.orderId,
            previousStage: 'Orders',
            newStage: 'Accounts',
            batchId: 'FULL',
            recordData: baseRecord,
            itemsOverride,
            extraDetails: { user: actor, batchAmount: baseRecord.totalOrderAmount },
          });
        } else if (body.action === 'approve') {
          await triggerEmailNotification({
            event: EMAIL_EVENTS.INVOICE_READY,
            orderId: body.orderId,
            previousStage: 'Accounts',
            newStage: 'Invoice',
            batchId: 'FULL',
            recordData: { ...baseRecord, paymentType: body.type || '' },
            itemsOverride,
            extraDetails: { user: actor, batchAmount: baseRecord.totalOrderAmount, paymentType: body.type || '' },
          });
        }
      } catch (emailErr) {
        console.error('[accounts] Non-fatal email trigger error:', emailErr.message);
      }
    }

    return {
      success: true,
      invoiceId: bill?.['Invoice ID'] || previous?.invoiceId,
      invoiceNumber: bill?.['Invoice Number'],
    };
  });
}
export async function accountsView(user, id) {
  const finance = hasModuleAccess(user, 'accounts'),
    invoice = hasModuleAccess(user, 'invoice');
  const receivables = hasModuleAccess(user, 'receivables');
  check(finance || receivables || invoice, 'Access denied');
  const { rows, db } = await read(false, !!id && finance);
  const visible = rows.filter(
    (r) =>
      r.account && !r.order['Fulfillment Mode'] &&
      (finance || r.account.status === 'Approved') &&
      (!id || r.id === id),
  );
  const scopedRows = db.Orders.filter(order => {
    if (!order['Fulfillment Mode'] || (id && order['Order ID'] !== id)) return false;
    const scope = JSON.parse(order['Accounts Approval Scope'] || 'null');
    return scope && (finance || scope.status === 'Approved' || scope.status === 'Invoiced');
  }).map(order => {
    const scope = JSON.parse(order['Accounts Approval Scope']);
    const orderId = order['Order ID'];
    const lines = scope.items.map(selection => {
      const original = db.Order_Items.find(item => item['Order ID'] === orderId && item['Order Item ID'] === selection.id);
      if (!original) return null;
      const ratio = Number(selection.qty) / Number(original['Ordered Qty']);
      return { ...original, 'Ordered Qty': selection.qty, 'Reserved Qty': selection.qty, 'GST Amount': Math.round(Number(original['GST Amount'] || 0) * ratio * 100) / 100, 'Total Amount': Math.round(Number(original['Total Amount'] || 0) * ratio * 100) / 100 };
    }).filter(Boolean);
    const history = db.Payments.filter(payment => {
      if (payment['Order ID'] !== orderId) return false;
      if (scope.invoiceId) return payment['Invoice ID'] === scope.invoiceId;
      try { return JSON.parse(payment.Remark || '{}').scopeId === scope.id; } catch { return false; }
    });
    const paid = history.filter(payment => /^(verified|cleared)$/i.test(payment['Payment Status'])).reduce((sum, payment) => sum + Number(payment['Payment Amount'] || 0), 0);
    const previousOrders = db.Orders.filter(other => other['Customer ID'] === order['Customer ID'] && other['Order ID'] !== orderId).map(other => {
      const invoices = db.Invoices.filter(invoice => invoice['Order ID'] === other['Order ID'] && !/^cancel/i.test(invoice['Invoice Status']));
      const receipts = db.Payments.filter(payment => payment['Order ID'] === other['Order ID'] && /^(verified|cleared)$/i.test(payment['Payment Status']));
      return { id: other['Order ID'], balance: Math.max(0, invoices.reduce((sum, invoice) => sum + Number(invoice['Total Invoice Amount'] || 0), 0) - receipts.reduce((sum, payment) => sum + Number(payment['Payment Amount'] || 0), 0)), invoices: invoices.map(invoice => invoice['Invoice ID']), history: receipts };
    });
    const earlierInvoices = db.Invoices.filter(invoice => invoice['Order ID'] === orderId && invoice['Invoice ID'] !== scope.invoiceId && !/^cancel/i.test(invoice['Invoice Status']));
    if (earlierInvoices.length) {
      const earlierIds = new Set(earlierInvoices.map(invoice => invoice['Invoice ID']));
      const earlierPayments = db.Payments.filter(payment => earlierIds.has(payment['Invoice ID']) && /^(verified|cleared)$/i.test(payment['Payment Status']));
      previousOrders.push({ id: orderId + ' (earlier batches)', balance: Math.max(0, earlierInvoices.reduce((sum, invoice) => sum + Number(invoice['Total Invoice Amount'] || 0), 0) - earlierPayments.reduce((sum, payment) => sum + Number(payment['Payment Amount'] || 0), 0)), invoices: [...earlierIds], history: earlierPayments });
    }
    const previous = previousOrders.reduce((sum, other) => sum + other.balance, 0);
    const stage = scope.status === 'Approved' ? 'Invoice' : scope.status === 'Invoiced' ? 'Dispatch' : 'Accounts';
    return { scoped: true, id: orderId, customer: order['Customer ID'], customerKey: order['Customer ID'], stage, order, account: { ...scope, remarks: scope.remarks || '', hold: scope.reason, invoiceId: scope.invoiceId || '' }, total: scope.total, paid, balance: Math.max(0, scope.total - paid), previous, overdueAmount: 0, overdue: false, committed: scope.status === 'Invoiced', paymentStatus: paid >= scope.total ? 'Fully Paid' : paid > 0 ? 'Partially Paid' : 'Unpaid', lines: id ? lines : [], history: finance && id ? history : [], previousOrders, contact: '' };
  });
  return {
    finance,
    invoice,
    rows: [...visible.map(({ lines, history, inv, order, ...row }) => {
      const { ['Accounts Record']: unused, ...fields } = order;
      fields['Order Date'] =
        normalizeExcelDate(fields['Order Date']) || fields['Order Date'];
      const customer = db.Customers?.find(
        (c) =>
          order['Quotation No'] && c['Quotation No'] === order['Quotation No'],
      );
      const peers =
        finance && id && row.customerKey
          ? rows.filter(
              (r) => r.customerKey === row.customerKey && r.id !== row.id,
            )
          : [];
      return {
        ...row,
        order: fields,
        lines: id ? lines : [],
        history: finance && id ? history : [],
        contact: customer?.['Contact Number'],
        previousOrders: peers.map((p) => ({
          id: p.id,
          balance: p.committed ? p.balance : null,
          invoices: p.inv.map((i) => i['Invoice ID']),
          history: p.history,
        })),
      };
    }), ...scopedRows],
  };
}

// Called only after dispatch-module authorization and field filtering.
export function completeReservedDispatch(id, fields, user) {
  return stockReservationMutex.runExclusive(async () => {
    const { db, rows, commit } = await read(true, false, true);
    const dispatch = db.Dispatch.find((d) => d['Dispatch ID'] === id);
    check(dispatch, 'Dispatch not found');
    if (dispatch['Dispatch Status'] === 'Completed')
      return { success: true, dispatchId: id };
    const r = rows.find((x) => x.id === dispatch['Order ID']);
    check(
      r?.stage === 'Dispatch' &&
        r.account?.dispatchId === id &&
        r.account.invoiceId === dispatch['Invoice ID'] &&
        r.balance <= r.account.balance,
      'Invalid dispatch or outstanding correction',
    );
    const sheet = process.env.INVENTORY_SHEET_NAME || 'Inventory';
    const source = process.env.O2D_DISPATCH_LOCATION || 'A RAIPUR';
    check(
      ['A RAIPUR', 'B RAIGARH', 'C AMBIKAPUR', 'D SATNA'].includes(source),
      'Invalid dispatch location',
    );
    const tallyHolds = [];
    const ops = [],
      totals = new Map();
    const key = (p) =>
      String(p || '')
        .trim()
        .toLowerCase();
    for (const i of r.lines) {
      const qty = Number(i['Ordered Qty']),
        part = key(i['Part No']);
      check(
        qty > 0 &&
          part &&
          Number(i['Reserved Qty']) === qty &&
          Number(i['Invoiced Qty']) === qty &&
          !Number(i['Dispatched Qty']),
        'Check invoiced and reserved quantities',
      );
      totals.set(part, (totals.get(part) || 0) + qty);
      ops.push({
        sheet: 'Order_Items',
        index: i._index,
        values: { 'Dispatched Qty': qty },
      });
    }
    check(totals.size, 'Missing dispatch lines');
    for (const [part, qty] of totals) {
      const matches = db[sheet].filter(
        (i) => key(i['Parts No'] || i['Part No.'] || i['Part No']) === part,
      );
      check(matches.length === 1, 'Check inventory record for ' + part);
      const current = Number(matches[0][source]);
      check(
        Number.isFinite(current) && current >= qty,
        'Insufficient ' + source + ' stock for ' + part,
      );
      tallyHolds.push({ part, location: source, expected: current - qty });
    }
    ops.push({
      sheet: 'Dispatch',
      index: dispatch._index,
      values: {
        ...fields,
        Remark: JSON.stringify({ note: fields.Remark || dispatch.Remark || '', tallyHolds }),
        'Approved By': user,
        'Dispatch Status': 'Completed',
      },
    });
    ops.push({
      sheet: 'Activity_Log',
      values: {
        'Activity ID': crypto.randomUUID(),
        'Order ID': r.id,
        'Entity ID': id,
        'Entity Type': 'Dispatch',
        Action: 'Dispatch completed',
        'Old Status': 'Pending',
        'New Status': 'Completed',
        'Performed By': user,
        Timestamp: new Date().toISOString(),
        Remark: source,
      },
    });
    await commit(ops);
    return { success: true, dispatchId: id };
  });
}
