import { createHash, randomUUID } from 'node:crypto';
import { canTransition } from '../orders/orderLifecycle.js';
import { hasModuleAccess } from '../permissions.js';

export class RuleError extends Error {}
export function check(ok, message) {
  if (!ok) throw new RuleError(message);
}
export const pending = 'Pending Verification';
export const today = () =>
  new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const amount = (n) => Number(String(n ?? '').replace(/[₹,\s]/g, ''));
const cents = (n) => Math.round(amount(n) * 100);
const sum = (rows, key) => rows.reduce((s, r) => s + cents(r[key]), 0);
const active = (p) =>
  !/^(cancelled|canceled|reversed|rejected)$/i.test(p['Payment Status']);
const verified = (p) =>
  /^(verified|cleared|paid|fully paid)$/i.test(p['Payment Status']);
function group(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const id = typeof key === 'function' ? key(row) : row[key];
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return groups;
}
const snapshot = (order, items) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        ...[
          'Order ID',
          'Customer ID',
          'Customer Name',
          'Payment Terms',
          'Total Order Amount',
          'GST Amount',
          'Order Value',
          'Division',
          'Terms Of Delivery',
        ].map((k) => order[k]),
        items.map(({ _index, ...item }) => item),
      ]),
    )
    .digest('hex');

export function records(db, policies = {}, date = today()) {
  const items = group(db.Order_Items, 'Order ID');
  const invoices = db.Invoices.filter(
    (i) => !/^cancel/i.test(i['Invoice Status']),
  );
  const owners = new Map(invoices.map((i) => [i['Invoice ID'], i['Order ID']]));
  const payments = group(
    db.Payments,
    (p) => p['Order ID'] || owners.get(p['Invoice ID']),
  );
  const bills = group(invoices, 'Order ID');
  // Optional order-level mapping for sync sources without stable customer IDs.
  const mapped = policies.byOrder || {};
  const rows = db.Orders.filter((o) => o['Order ID']).map((order) => {
    const id = order['Order ID'],
      customer = order['Customer ID'],
      stage = order['Order Status'];
    const customerKey = String(customer || mapped[id] || '').trim();
    const lines = items.get(id) || [],
      history = payments.get(id) || [],
      inv = bills.get(id) || [];
    const account = JSON.parse(order['Accounts Record'] || 'null');
    const total = inv.length
      ? sum(inv, 'Total Invoice Amount')
      : cents(order['Total Order Amount']);
    const paid = sum(
      history.filter(
        (p) =>
          verified(p) &&
          (!p['Invoice ID'] || owners.get(p['Invoice ID']) === id),
      ),
      'Payment Amount',
    );
    const balance = total - paid;
    const stale =
      account?.status === 'Approved' &&
      !inv.length &&
      account.snapshot !== snapshot(order, lines);
    const committed =
      stage !== 'Cancelled' &&
      (inv.length ||
        account?.status === 'Approved' ||
        [
          'Invoice',
          'Payment',
          'Dispatch',
          'Delivery',
          'Partially Delivered',
          'Delivered',
          'Closed',
        ].includes(stage));
    return {
      order,
      id,
      customer,
      customerKey,
      stage,
      lines,
      history,
      inv,
      account,
      stale,
      committed: Boolean(committed),
      total: total / 100,
      paid: paid / 100,
      balance: balance / 100,
      paymentStatus:
        paid <= 0 ? 'Unpaid' : balance > 0 ? 'Partially Paid' : 'Fully Paid',
      overdue: balance > 0 && !!account?.due && account.due < date,
    };
  });
  // Aggregate once per customer. Subtract the current commitment on read
  // so rechecking an approval never reserves its exposure twice.
  const exposure = new Map(),
    missingIds = new Set();
  const name = (r) =>
    String(r.order['Customer Name'] || '')
      .trim()
      .toLowerCase();
  const invalid = (r) =>
    !Number.isFinite(r.balance) || !(r.total > 0) || r.balance < 0;
  const unknownDue = (r) => !!r.balance && !r.account?.due;
  for (const r of rows) {
    if (!r.committed) continue;
    if (!r.customerKey) {
      if (name(r)) missingIds.add(name(r));
      continue;
    }
    const e = exposure.get(r.customerKey) || {
      count: 0,
      invalid: 0,
      unknown: 0,
      balance: 0,
      late: 0,
    };
    e.count++;
    if (invalid(r)) e.invalid++;
    else e.balance += cents(r.balance);
    if (unknownDue(r)) e.unknown++;
    if (r.overdue) e.late += cents(r.balance);
    exposure.set(r.customerKey, e);
  }
  for (const r of rows) {
    const policy = Object.hasOwn(policies, r.customerKey)
      ? policies[r.customerKey]
      : null;
    const e = exposure.get(r.customerKey);
    const peers = (e?.count || 0) - Number(r.committed);
    const known = !!r.customerKey && !missingIds.has(name(r)) && !e?.invalid;
    r.previous =
      known && peers
        ? (e.balance - (r.committed ? cents(r.balance) : 0)) / 100
        : null;
    r.overdueAmount =
      known && peers && e.unknown === Number(r.committed && unknownDue(r))
        ? (e.late - (r.committed && r.overdue ? cents(r.balance) : 0)) / 100
        : null;
    r.limit = policy?.limit;
    r.days = policy?.days;
    r.available =
      known && Number.isFinite(r.limit)
        ? (cents(r.limit) - cents(r.previous)) / 100
        : null;
    r.eligible =
      known &&
      policy?.eligible === true &&
      Number.isInteger(r.days) &&
      r.days > 0 &&
      r.available !== null &&
      r.balance <= r.available &&
      (!peers || r.overdueAmount === 0);
  }
  return rows;
}

function reserved(r) {
  check(
    r.total > 0 && Number.isFinite(r.total) && r.lines.length && !r.inv.length,
    'Valid uninvoiced order required',
  );
  check(
    new Set(r.lines.map((i) => i['Order Item ID'])).size === r.lines.length &&
      r.lines.every((i) => {
        const q = amount(i['Ordered Qty']);
        return (
          i['Order Item ID'] &&
          i['Part No'] &&
          Number.isFinite(q) &&
          q > 0 &&
          amount(i['Total Amount']) >= 0 &&
          amount(i['Required Qty'] || q) === q &&
          amount(i['Reserved Qty']) === q &&
          amount(i['Available Qty']) >= q &&
          amount(i['Short Qty']) === 0 &&
          amount(i['Invoiced Qty']) === 0 &&
          amount(i['Dispatched Qty']) === 0 &&
          amount(i['Delivered Qty']) === 0
        );
      }),
    'All items must be fully reserved and uninvoiced',
  );
  check(
    sum(r.lines, 'Total Amount') === cents(r.total),
    'Order and line amounts differ',
  );
}

function validate(r, a, date) {
  reserved(r);
  check(
    !r.history.some((p) => active(p) && !verified(p)),
    'Verify or reverse pending payments first',
  );
  check(r.paid >= 0 && r.balance >= 0, 'Invalid payment total');
  if (a.type === 'Immediate Payment')
    return check(r.balance === 0, 'Full verified payment required');
  check(
    a.type === 'Credit Payment'
      ? r.paid === 0
      : a.type === 'Partial Payment' && r.paid > 0 && r.balance > 0,
    'Invalid payment type or amount',
  );
  check(r.eligible, 'Credit unavailable, overdue, unknown or over limit');
  check(
    a.remarks &&
      validDate(a.due) &&
      a.due >= date &&
      Date.parse(a.due) - Date.parse(date) <= r.days * 86400000,
    'Credit requires remarks and a due date within the authorized period',
  );
}
function validDate(d) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(d) &&
    Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().startsWith(d)
  );
}
export function plan(
  rows,
  b,
  user,
  now = new Date().toISOString(),
  date = today(),
) {
  const { action, orderId: id } = b;
  const permission =
    action === 'send'
      ? 'order'
      : ['invoice', 'dispatch'].includes(action)
        ? 'invoice'
        : 'accounts';
  check(hasModuleAccess(user, permission), 'Access denied');
  const actor = user.sub || user.username;
  const r = rows.find((x) => x.id === id);
  check(
    actor && r && rows.filter((x) => x.id === id).length === 1,
    'Unique order and authenticated user required',
  );
  const ops = [];
  const put = (sheet, row, values) =>
    ops.push({ sheet, index: row?._index, values });
  const move = (stage) =>
    put('Orders', r.order, {
      'Order Status': stage,
      'Current Stage': stage,
      'Updated By': actor,
      'Updated Date': now,
    });
  const a = { ...r.account };
  const remarks = String(b.remarks || '').trim();
  let related = id,
    old = r.stage,
    next = old,
    event = action;
  const audit = (name, from, to) =>
    put('Activity_Log', null, {
      'Activity ID': randomUUID(),
      'Entity Type': 'Accounts',
      'Entity ID': related,
      'Order ID': id,
      Action: name,
      'Old Status': from,
      'New Status': to,
      'Performed By': actor,
      Department: 'Accounts',
      Timestamp: now,
      Remark: remarks,
    });
  const save = () =>
    put('Orders', r.order, {
      'Accounts Record': JSON.stringify({
        ...a,
        updatedAt: now,
        revision: (a.revision || 0) + 1,
      }),
    });
  check(r.stage !== 'Cancelled', 'Order cancelled');
  if (action === 'send') {
    if (r.account) return [];
    check(
      !!r.stage &&
        r.stage !== 'Invoice' &&
        r.stage !== 'Accounts' &&
        canTransition(r.stage, 'Accounts'),
      'Not available',
    );
    reserved(r);
    Object.assign(a, { status: pending, createdAt: now, createdBy: actor });
    move((next = 'Accounts'));
    save();
    event = 'Sent to Accounts';
  } else {
    check(a.status, 'Accounts verification required');
    const review = r.stage === 'Accounts' && a.status === pending;
    if (['record', 'verify', 'reverse'].includes(action)) {
      check(
        review || (a.status === 'Approved' && r.inv.length === 1),
        'Payment changes require open verification or an issued invoice',
      );
      const base = {
        'Order ID': id,
        'Customer ID': r.customer,
        'Invoice ID': r.inv[0]?.['Invoice ID'] || '',
        'Invoice Amount': r.total,
      };
      old = r.paymentStatus;
      let delta = 0;
      if (action === 'record') {
        if (
          review &&
          ['Immediate Payment', 'Partial Payment', 'Credit Payment'].includes(
            b.type,
          )
        ) {
          Object.assign(a, {
            type: b.type,
            due: b.type === 'Immediate Payment' ? '' : String(b.due || ''),
            remarks,
          });
          save();
        }
        const ref = String(b.reference || '').trim(),
          value = Number(b.amount);
        check(
          ref &&
            typeof b.reference === 'string' &&
            validDate(b.date) &&
            b.date <= date &&
            ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Other'].includes(
              b.mode,
            ),
          'Valid reference, date and mode required',
        );
        check(
          ['string', 'number'].includes(typeof b.amount) &&
            Number.isSafeInteger(cents(value)) &&
            value > 0 &&
            cents(value) / 100 === value,
          'Invalid payment amount',
        );
        const duplicate = r.history.find(
          (p) =>
            String(p['Transaction Reference']).trim().toLowerCase() ===
            ref.toLowerCase(),
        );
        if (duplicate) {
          check(
            active(duplicate) &&
              cents(duplicate['Payment Amount']) === cents(value) &&
              duplicate['Payment Mode'] === b.mode &&
              duplicate['Payment Date'] === b.date,
            'Reference already used',
          );
          return [];
        }
        check(
          sum(r.history.filter(active), 'Payment Amount') + cents(value) <=
            cents(r.total),
          'Overpayment',
        );
        related = 'AP-' + randomUUID();
        put('Payments', null, {
          ...base,
          'Payment ID': related,
          'Payment Amount': value,
          'Payment Date': b.date,
          'Payment Mode': b.mode,
          'Transaction Reference': ref,
          'Payment Status': 'Pending',
          Remark: remarks,
        });
        event = 'Payment recorded';
      } else {
        const p = r.history.find((p) => p['Payment ID'] === b.paymentId);
        check(
          p && p['Payment ID'].startsWith('AP-'),
          'Unknown Accounts payment',
        );
        related = b.paymentId;
        if (action === 'verify') {
          if (verified(p)) return [];
          delta = cents(p['Payment Amount']);
          check(
            p['Payment Status'] === 'Pending' &&
              delta > 0 &&
              delta <= cents(r.balance),
            'Invalid pending payment',
          );
          put('Payments', p, {
            'Payment Status': 'Verified',
            'Verified By': actor,
            'Verification Date': now,
          });
          event = review ? 'Payment verified' : 'Outstanding payment collected';
        } else {
          check(remarks && active(p), 'Reversal reason required');
          if (verified(p)) delta = -cents(p['Payment Amount']);
          put('Payments', p, { 'Payment Status': 'Reversed' });
          event = 'Payment reversed';
        }
      }
      const paid = cents(r.paid) + delta;
      next =
        paid === 0
          ? 'Unpaid'
          : paid === cents(r.total)
            ? 'Fully Paid'
            : 'Partially Paid';
      if (next !== old) audit('Payment status updated', old, next);
    } else if (action === 'invoice') {
      if (a.invoiceId && r.inv.some((i) => i['Invoice ID'] === a.invoiceId))
        return [];
      check(
        a.status === 'Approved' &&
          r.stage === 'Invoice' &&
          !r.stale &&
          a.paid === r.paid &&
          a.customerKey === r.customerKey,
        'Current Accounts approval required',
      );
      validate(r, a, date);
      related = a.invoiceId = 'AI-' + randomUUID();
      const number = 'INV-' + related.slice(3, 15).toUpperCase();
      const base = {
        'Invoice ID': related,
        'Order ID': id,
        'Customer ID': r.customer,
      };
      put('Invoices', null, {
        ...base,
        'Invoice Number': number,
        'Invoice Date': date,
        'Payment Terms': r.order['Payment Terms'],
        'Basic Amount': sum(r.lines, 'Basic Amount') / 100,
        'GST Amount': sum(r.lines, 'GST Amount') / 100,
        'Total Invoice Amount': r.total,
        'Invoice Status': 'Generated',
        'Created By': actor,
        'Created Date': now,
      });
      for (const i of r.lines) {
        const fields = Object.fromEntries(
          [
            'Part No',
            'Description',
            'HSN Code',
            'UOM',
            'Unit Price',
            'Discount',
            'GST Rate',
            'Basic Amount',
            'GST Amount',
            'Total Amount',
          ].map((k) => [k, i[k]]),
        );
        put('Invoice_Items', null, {
          ...fields,
          'Invoice Item ID': 'AL-' + randomUUID(),
          'Invoice ID': related,
          Quantity: amount(i['Ordered Qty']),
          Source: 'Order',
        });
        put('Order_Items', i, { 'Invoiced Qty': amount(i['Ordered Qty']) });
      }
      for (const p of r.history)
        put('Payments', p, {
          'Invoice ID': related,
          'Invoice Amount': r.total,
        });
      save();
      event = 'Invoice created';
      next = 'Generated';
    } else if (action === 'dispatch') {
      check(
        a.status === 'Approved' &&
          a.invoiceId &&
          r.inv.length === 1 &&
          r.inv[0]['Invoice ID'] === a.invoiceId &&
          a.total === r.total,
        'Approved invoice required',
      );
      if (a.dispatchId) return [];
      check(r.stage === 'Invoice', 'Invoice stage required');
      check(
        r.balance <= a.balance &&
          !r.history.some((p) => active(p) && !verified(p)),
        'Resolve payment corrections before dispatch',
      );
      check(
        r.lines.length &&
          r.lines.every(
            (i) =>
              amount(i['Ordered Qty']) > 0 &&
              amount(i['Invoiced Qty']) === amount(i['Ordered Qty']) &&
              amount(i['Reserved Qty']) >= amount(i['Ordered Qty']),
          ),
        'Invoiced quantities must remain reserved',
      );
      related = a.dispatchId = 'AD-' + randomUUID();
      const items = r.lines.map((i) => ({
        orderItemId: i['Order Item ID'],
        partNo: i['Part No'],
        description: i.Description,
        dispatchQty: amount(i['Ordered Qty']),
      }));
      put('Dispatch', null, {
        'Dispatch ID': related,
        'Order ID': id,
        'Invoice ID': a.invoiceId,
        'Dispatch Number': 'DSP-' + related.slice(3, 15),
        'Dispatch Date': date,
        'Customer ID': r.customer,
        'Dispatch Qty': items.reduce((n, i) => n + i.dispatchQty, 0),
        'Dispatch Status': 'Pending',
        'Prepared By': actor,
        'Items Detail': JSON.stringify(items),
      });
      move((next = 'Dispatch'));
      save();
      event = 'Sent to Dispatch';
    } else {
      old = a.status;
      if (action === 'resume') {
        check(
          a.status === 'On Hold' ||
            (a.status === 'Approved' && r.stage === 'Invoice' && !r.inv.length),
          'Cannot reopen',
        );
        move('Accounts');
        Object.assign(a, {
          status: pending,
          approvedBy: null,
          approvedAt: null,
          snapshot: null,
          hold: null,
        });
        event = 'Verification reopened';
      } else {
        if (action === 'approve' && a.status === 'Approved') return [];
        check(review, 'Pending verification required');
        if (action === 'hold') {
          check(remarks, 'Hold reason required');
          a.hold = remarks;
          a.status = 'On Hold';
          event = 'Accounts on hold';
        } else {
          check(
            ['save', 'approve'].includes(action) &&
              [
                'Immediate Payment',
                'Credit Payment',
                'Partial Payment',
              ].includes(b.type),
            'Choose payment type',
          );
          Object.assign(a, {
            type: b.type,
            due: b.type === 'Immediate Payment' ? '' : String(b.due || ''),
            remarks,
          });
          event = 'Payment details saved';
          if (action === 'approve') {
            if (
              ['Immediate Payment', 'Partial Payment'].includes(b.type) &&
              b.amount &&
              b.reference
            ) {
              const ref = String(b.reference || '').trim();
              const value = Number(b.amount);
              const mode = b.mode || 'Bank Transfer';
              const pDate = b.date || date;
              check(
                ref &&
                  validDate(pDate) &&
                  pDate <= date &&
                  ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Other'].includes(mode),
                'Valid reference, date and mode required',
              );
              check(
                ['string', 'number'].includes(typeof b.amount) &&
                  Number.isSafeInteger(cents(value)) &&
                  value > 0 &&
                  cents(value) / 100 === value,
                'Invalid payment amount',
              );
              const duplicate = r.history.find(
                (p) =>
                  String(p['Transaction Reference']).trim().toLowerCase() ===
                  ref.toLowerCase(),
              );
              if (!duplicate) {
                check(
                  sum(r.history.filter(active), 'Payment Amount') + cents(value) <=
                    cents(r.total),
                  'Overpayment',
                );
                related = 'AP-' + randomUUID();
                const base = {
                  'Order ID': id,
                  'Customer ID': r.customer,
                  'Invoice ID': r.inv[0]?.['Invoice ID'] || '',
                  'Invoice Amount': r.total,
                };
                put('Payments', null, {
                  ...base,
                  'Payment ID': related,
                  'Payment Amount': value,
                  'Payment Date': pDate,
                  'Payment Mode': mode,
                  'Transaction Reference': ref,
                  'Payment Status': 'Verified',
                  'Verified By': actor,
                  'Verification Date': now,
                  Remark: remarks,
                });
                r.paid = (cents(r.paid) + cents(value)) / 100;
                r.balance = (cents(r.total) - cents(r.paid)) / 100;
              }
            }
            validate(r, a, date);
            Object.assign(a, {
              status: 'Approved',
              customerKey: r.customerKey,
              total: r.total,
              paid: r.paid,
              balance: r.balance,
              limit: r.limit,
              days: r.days,
              previous: r.previous,
              approvedBy: actor,
              approvedAt: now,
              snapshot: snapshot(r.order, r.lines),
            });
            audit('Order sent to Invoice', 'Accounts', 'Invoice');
            move('Invoice');
            event = 'Accounts approved • ' + a.type;
          }
        }
      }
      next = a.status;
      save();
    }
  }
  audit(event, old, next);
  return ops;
}
