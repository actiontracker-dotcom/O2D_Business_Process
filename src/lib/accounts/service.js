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

  const creditPolicies = await loadCustomerCreditPolicies();
  try {
    const envPolicies = JSON.parse(process.env.O2D_CREDIT_POLICY || '{}');
    for (const [k, v] of Object.entries(envPolicies)) {
      if (k !== '*' && k !== 'default' && !creditPolicies[k]) {
        creditPolicies[k] = v;
      }
    }
  } catch {}

  const rows = records(db, creditPolicies);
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
  return stockReservationMutex.runExclusive(async () => {
    const { rows, commit } = await read(true);
    const ops = plan(rows, body, user);
    if (ops.length) await commit(ops);
    const previous = rows.find((r) => r.id === body.orderId).account;
    const bill = ops.find((o) => o.sheet === 'Invoices')?.values;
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
      r.account &&
      (finance || r.account.status === 'Approved') &&
      (!id || r.id === id),
  );
  return {
    finance,
    invoice,
    rows: visible.map(({ lines, history, inv, order, ...row }) => {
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
    }),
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
      ops.push({
        sheet,
        index: matches[0]._index,
        values: { [source]: current - qty },
      });
    }
    ops.push({
      sheet: 'Dispatch',
      index: dispatch._index,
      values: {
        ...fields,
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

export async function loadCustomerCreditPolicies() {
  try {
    await ensureSheetExists(
      SHEET_NAMES.CUSTOMER_CREDIT_POLICIES,
      TAB_SCHEMAS[SHEET_NAMES.CUSTOMER_CREDIT_POLICIES]
    );
    const rows = await getRows(SHEET_NAMES.CUSTOMER_CREDIT_POLICIES);
    const policies = {};
    for (const r of rows) {
      const cid = parseText(r['Customer ID']);
      if (!cid) continue;
      const allowed = parseText(r['Credit Allowed']).toLowerCase() === 'yes';
      const limit = parseNumberOrZero(r['Credit Limit']);
      const days = parseIntSafe(r['Credit Days'], 0);
      const status = parseText(r['Credit Policy Status']) || 'Active';
      const eligible = allowed && status.toLowerCase() === 'active' && limit > 0 && days > 0;
      policies[cid] = {
        eligible,
        allowed,
        limit,
        days,
        status,
        remarks: parseText(r['Credit Remarks']),
        approvedBy: parseText(r['Approved By']),
        approvedAt: parseText(r['Approved At']),
        lastUpdatedBy: parseText(r['Last Updated By']),
        lastUpdatedAt: parseText(r['Last Updated At']),
      };
    }
    return policies;
  } catch (err) {
    console.warn('[Accounts] Could not load credit policies:', err.message);
    return {};
  }
}

export async function getCustomerCreditPolicies(user) {
  const finance = hasModuleAccess(user, 'accounts');
  const isAdmin = user.role === 'Admin';
  check(finance || isAdmin, 'Access denied: Accounts or Admin permission required');

  const { rows, db } = await read(false, true);
  const creditPolicies = await loadCustomerCreditPolicies();

  const customerMap = new Map();
  const customerRows = db.Customers || [];
  for (const c of customerRows) {
    const cid = parseText(c['Customer ID']);
    const cname = parseText(c['Customer Name']);
    if (cid && !customerMap.has(cid)) {
      customerMap.set(cid, cname || cid);
    }
  }

  for (const r of rows) {
    if (r.customerKey && !customerMap.has(r.customerKey)) {
      customerMap.set(r.customerKey, parseText(r.order['Customer Name']) || r.customerKey);
    }
  }

  try {
    const cpRows = await getRows(SHEET_NAMES.CUSTOMER_CREDIT_POLICIES);
    for (const cp of cpRows) {
      const cid = parseText(cp['Customer ID']);
      const cname = parseText(cp['Customer Name']);
      if (cid && !customerMap.has(cid)) {
        customerMap.set(cid, cname || cid);
      }
    }
  } catch {}

  const result = [];
  for (const [cid, cname] of customerMap.entries()) {
    const pol = creditPolicies[cid] || null;
    const customerOrders = rows.filter((r) => r.customerKey === cid);
    const outstanding = customerOrders
      .filter((r) => r.committed)
      .reduce((sum, r) => sum + (r.balance || 0), 0);
    const overdue = customerOrders
      .filter((r) => r.committed && r.overdue)
      .reduce((sum, r) => sum + (r.balance || 0), 0);

    const isConfigured = !!pol;
    const limit = pol ? pol.limit : null;
    const days = pol ? pol.days : null;
    const available = isConfigured && Number.isFinite(limit) ? Math.max(0, limit - outstanding) : null;

    result.push({
      customerId: cid,
      customerName: cname,
      creditAllowed: pol ? (pol.allowed ? 'Yes' : 'No') : 'Not Configured',
      creditLimit: limit,
      creditDays: days,
      creditPolicyStatus: pol ? pol.status : 'Not Configured',
      creditRemarks: pol?.remarks || '',
      approvedBy: pol?.approvedBy || '',
      approvedAt: pol?.approvedAt || '',
      lastUpdatedBy: pol?.lastUpdatedBy || '',
      lastUpdatedAt: pol?.lastUpdatedAt || '',
      isConfigured,
      outstanding,
      overdue,
      available,
      eligible: pol ? pol.eligible : false,
    });
  }

  result.sort((a, b) => a.customerName.localeCompare(b.customerName));
  return { success: true, customers: result };
}

export async function saveCustomerCreditPolicy(body, user) {
  const finance = hasModuleAccess(user, 'accounts');
  const isAdmin = user.role === 'Admin';
  check(finance || isAdmin, 'Access denied: Accounts or Admin permission required');

  const { customerId, customerName, creditAllowed, creditLimit, creditDays, creditPolicyStatus, creditRemarks } = body;
  const cid = String(customerId || '').trim();
  check(cid, 'Customer ID is required');

  const allowed = String(creditAllowed || '').trim().toLowerCase() === 'yes';
  const limit = parseNumberOrZero(creditLimit);
  const days = parseIntSafe(creditDays, 0);
  const status = String(creditPolicyStatus || '').trim() || 'Active';
  const remarks = String(creditRemarks || '').trim();
  const actor = user.sub || user.username || 'System';
  const now = new Date().toISOString();

  if (allowed) {
    check(limit > 0, 'Credit Limit must be a positive amount when credit is allowed');
    check(days > 0, 'Credit Days must be a positive integer when credit is allowed');
  }

  await ensureSheetExists(
    SHEET_NAMES.CUSTOMER_CREDIT_POLICIES,
    TAB_SCHEMAS[SHEET_NAMES.CUSTOMER_CREDIT_POLICIES]
  );

  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.CUSTOMER_CREDIT_POLICIES, { forceRefresh: true });
  let existingIndex = -1;
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Customer ID']) === cid) {
      existingIndex = i;
      break;
    }
  }

  const values = {
    'Customer ID': cid,
    'Customer Name': customerName || cid,
    'Credit Allowed': allowed ? 'Yes' : 'No',
    'Credit Limit': limit,
    'Credit Days': days,
    'Credit Policy Status': status,
    'Credit Remarks': remarks,
    'Last Updated By': actor,
    'Last Updated At': now,
  };

  if (existingIndex >= 0) {
    await updateRow(SHEET_NAMES.CUSTOMER_CREDIT_POLICIES, existingIndex, values);
  } else {
    values['Approved By'] = actor;
    values['Approved At'] = now;
    await appendRow(SHEET_NAMES.CUSTOMER_CREDIT_POLICIES, values);
  }

  invalidateAllSheetsCache();

  return {
    success: true,
    message: `Credit policy for ${customerName || cid} saved successfully!`,
  };
}
