import { computeStockReconciliationPlan } from '../orders/reservationService.js';
import { mapRowToRecord, buildHeaderIndex } from '../googleSheets/sheetHelpers.js';
import { calculateInventoryFields } from '../calculations/inventoryCalculations.js';
import { fulfillmentView, summaryOperations } from './model.mjs';
import { applyOperations } from './commands.mjs';
import { randomUUID } from 'node:crypto';

export function pendingTallyParts(db, inventorySheet) {
  const pending = new Set();
  const norm = (value) => String(value || '').replace(/\s+/g, '').toLowerCase();
  const checkMarker = (part, location, expected) => {
    if (!Number.isFinite(expected)) return;
    const key = norm(part);
    const displayKey = String(part || '').trim().toLowerCase();
    const rows = (db[inventorySheet] || []).filter(r => norm(r['Parts No'] || r['Part No.'] || r['Part No']) === key);
    const quantity = Number(rows[0]?.[location]);
    if (rows.length !== 1 || !Number.isFinite(quantity) || quantity > expected) pending.add(displayKey);
  };
  for (const item of db.Dispatch_Items || []) {
    if (['Reversed', 'Cancelled'].includes(item.Status)) continue;
    let marker;
    try { marker = JSON.parse(item.Remark || '{}'); } catch { continue; }
    if (!Number.isFinite(marker.tallyExpected)) continue;
    checkMarker(item['Part No'], item['Stock Location'], marker.tallyExpected);
  }
  for (const dispatch of db.Dispatch || []) {
    if (dispatch['Dispatch Status'] !== 'Completed') continue;
    let marker;
    try { marker = JSON.parse(dispatch.Remark || '{}'); } catch { continue; }
    for (const hold of marker.tallyHolds || []) checkMarker(hold.part, hold.location, hold.expected);
  }
  return pending;
}

// Shared adapter for manual/automatic stock checks and fulfillment release/reversal.
// Managed cumulative columns are reconciled from transaction rows before allocation.
export function stockOperations(db, headers, inventorySheet, user, now = new Date().toISOString(), previousSnapshot = null) {
  const pending = pendingTallyParts(db, inventorySheet);
  const norm = (value) => String(value || '').replace(/\s+/g, '').toLowerCase();
  const pendingNorm = new Set([...pending].map(norm));
  const isPendingPart = (part) => {
    const key = norm(part);
    return Boolean(key && pendingNorm.has(key));
  };

  // Defer allocation only for parts whose Tally deduction hasn't synced yet.
  // Unrelated parts that are restocked in Inventory can still allocate immediately.
  const ordersWithActivePending = new Set(
    (db.Order_Items || [])
      .filter((i) => isPendingPart(i['Part No']) && Number(i['Ordered Qty'] || i['Required Qty'] || 0) > Number(i['Dispatched Qty'] || 0))
      .map((i) => i['Order ID'])
  );

  const derived = [];
  for (const o of db.Orders.filter(o => o['Fulfillment Mode'] && !['Delivered', 'Cancelled', 'Closed'].includes(o['Order Status']) && !ordersWithActivePending.has(o['Order ID']))) {
    derived.push(...summaryOperations(fulfillmentView(db, o['Order ID']), now, user));
  }
  const current = applyOperations(db, derived);
  const inventoryRecords = current[inventorySheet].map(row => {
    const raw = mapRowToRecord(headers[inventorySheet].map(k => row[k]), buildHeaderIndex(headers[inventorySheet]));
    const partNo = raw.partNo || raw.partNoAlt;
    const isPending = isPendingPart(partNo);
    return { partNo, hasPartNo: !!partNo && !isPending, calc: isPending ? { totalQty: 0 } : calculateInventoryFields(raw) };
  });
  const eligibleItemRows = current.Order_Items
    .filter(i => !isPendingPart(i['Part No']))
    .map(i => ({ ...i, __rowIndex: i._index - 1 }));
  const eligibleOrderRows = current.Orders
    .filter(o => !ordersWithActivePending.has(o['Order ID']))
    .map(o => ({ ...o, __rowIndex: o._index - 1 }));
  const eligibleMrRows = current.Material_Requests
    .filter(i => !ordersWithActivePending.has(i['Order ID']) && !isPendingPart(i['Part No']))
    .map(i => ({ ...i, __rowIndex: i._index - 1 }));

  const plan = computeStockReconciliationPlan({
    inventoryRecords,
    orderRows: eligibleOrderRows,
    itemRows: eligibleItemRows,
    mrRows: eligibleMrRows,
    previousSnapshot,
    nowIso: now,
    user,
  });

  const ops = derived.filter(op => Object.entries(op.values).some(([k, v]) => !['Last Fulfillment Update', 'Updated Date', 'Updated By'].includes(k) && db[op.sheet].find(r => r._index === op.index)?.[k] !== v));
  for (const [sheet, updates] of [['Order_Items', plan.itemUpdates], ['Orders', plan.orderUpdates], ['Material_Requests', plan.mrUpdatesBatch]]) {
    for (const u of updates) ops.push({ sheet, index: u.rowIndex + 1, values: u.values });
  }
  for (const r of plan.mrRowsToCreate) ops.push({ sheet: 'Material_Requests', values: { ...r.row, 'Material Request ID': 'MR-' + randomUUID() } });
  // Allocation can change shortage and item status. Reconcile those summaries
  // within this batch, so a second unchanged check has no cleanup work to do.
  const allocated = applyOperations(db, ops);
  for (const o of allocated.Orders.filter(o => o['Fulfillment Mode'] && !['Delivered', 'Cancelled', 'Closed'].includes(o['Order Status']) && !ordersWithActivePending.has(o['Order ID']))) {
    for (const op of summaryOperations(fulfillmentView(allocated, o['Order ID']), now, user)) {
      const existing = allocated[op.sheet].find(r => r._index === op.index);
      if (Object.entries(op.values).some(([k, v]) => !['Last Fulfillment Update', 'Updated Date', 'Updated By'].includes(k) && existing[k] !== v)) ops.push(op);
    }
  }
  if (pending.size) return { deferred: true, pendingParts: [...pending], ops, plan };
  return { ops, plan };
}
