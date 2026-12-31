import { getSheetsClient, getConfiguredSheetId } from '../googleSheets/googleSheetsClient.js';
import { invalidateAllSheetsCache } from '../googleSheets/googleSheetsService.js';
import { requestsFor } from '../accounts/service.js';
import { TAB_SCHEMAS, INVENTORY_SHEET_NAME } from '../googleSheets/sheetConfig.js';
import { schemaPreview } from './schema.mjs';
import { fulfillmentView, requireCondition as check } from './model.mjs';
import { planFulfillment, applyOperations } from './commands.mjs';

export const fulfillmentEnabled = () => true;
export const fulfillmentTables = ['Orders', 'Order_Items', 'Material_Requests', 'Invoices', 'Invoice_Items', 'Payments', 'Dispatch', 'Dispatch_Items', 'Delivery', 'Delivery_Items', 'Activity_Log', INVENTORY_SHEET_NAME];

// The revision is read BEFORE values. A competing participating writer invalidates
// this snapshot; the entire batch then fails. Never retry a stale write batch.
export async function readTransaction(tables = fulfillmentTables) {
  const spreadsheetId = getConfiguredSheetId(), api = (await getSheetsClient()).spreadsheets;
  const { data: meta } = await api.get({ spreadsheetId, fields: 'sheets(properties(sheetId,title)),namedRanges(namedRangeId,name)' });
  const ids = Object.fromEntries(meta.sheets.map(({ properties: p }) => [p.title, p.sheetId]));
  const present = tables.filter(t => ids[t] !== undefined);
  const { data } = await api.values.batchGet({ spreadsheetId, ranges: present.map(t => `'${t}'`), valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'FORMATTED_STRING' });
  const db = {}, headers = {};
  data.valueRanges.forEach(({ values = [] }, i) => {
    const sheet = present[i], [rawColumns = [], ...rows] = values;
    const cols = rawColumns.map(c => (TAB_SCHEMAS[sheet] || []).find(k => k.trim().toLowerCase() === String(c).trim().toLowerCase()) || c);
    headers[sheet] = cols;
    db[sheet] = rows.map((r, index) => ({ ...Object.fromEntries(cols.map((k, c) => [k, r[c] ?? ''])), _index: index + 1, __rowIndex: index })).filter(r => cols.some(k => r[k] !== ''));
  });
  return { db, headers, async commit(ops) {
    if (!ops.length) return;
    check(!ops.some(op => op.sheet === 'Inventory' || op.sheet === INVENTORY_SHEET_NAME), 'Inventory is read-only');
    const version = meta.namedRanges?.find(n => n.name === 'O2D_Accounts_Revision');
    const requests = requestsFor(ops, headers, ids, version);
    try { await api.batchUpdate({ spreadsheetId, requestBody: { requests } }, { retry: false }); }
    catch (e) {
      // A timeout can mean the atomic commit succeeded. Client must replay the
      // same Operation ID; the audit entry resolves it without duplicate effects.
      const error = new Error('Transaction conflict or uncertain result. Refresh and retry using the same Operation ID.');
      error.status = 409; throw error;
    } finally { invalidateAllSheetsCache(); }
  } };
}

export async function fulfillmentPreview(orderId) {
  const tx = await readTransaction();
  const schema = schemaPreview(tx.headers);
  const views = orderId ? [fulfillmentView(tx.db, orderId)] : tx.db.Orders.filter(o => o['Order ID']).map(o => fulfillmentView(tx.db, o['Order ID']));
  return { schema, enabled: fulfillmentEnabled(), orders: views };
}

export async function mutateFulfillment(body, user) {
  const tx = await readTransaction();
  const schema = schemaPreview(tx.headers);
  check(schema.ready, 'Fulfillment schema migration required: ' + JSON.stringify(schema.issues), 503);
  const { ops, result } = planFulfillment(tx.db, body, user, { inventorySheet: INVENTORY_SHEET_NAME });
  if (ops.length && body.action !== 'dispatch') {
    const { stockOperations } = await import('./stock.mjs');
    const after = applyOperations(tx.db, ops);
    const stock = stockOperations(after, tx.headers, INVENTORY_SHEET_NAME, user.sub || user.username);
    ops.push(...stock.ops);
  }
  await tx.commit(ops);
  if (body.action === 'dispatch' && ops.length) {
    // The dispatch commit invalidates caches. Read Tally again before any FIFO
    // allocation; stockOperations defers while its fresh value is still stale.
    try {
      const fresh = await readTransaction();
      const { stockOperations } = await import('./stock.mjs');
      const stock = stockOperations(fresh.db, fresh.headers, INVENTORY_SHEET_NAME, user.sub || user.username);
      if (stock.ops.length) await fresh.commit(stock.ops);
    } catch {
      // Dispatch already committed. The next stock check will retry safely.
    }
  }

  // Trigger department-entry phase email ONLY after atomic sheet commit succeeds.
  // SMTP / queue errors are swallowed inside triggerEmailNotification so business state is never rolled back.
  if (ops.length && ['request', 'approve', 'invoice'].includes(body.action)) {
    try {
      const { triggerEmailNotification, EMAIL_EVENTS } = await import('../email/emailService.js');
      const after = applyOperations(tx.db, ops);
      const afterView = fulfillmentView(after, body.orderId);
      const order = afterView.order || {};
      const scope = (() => {
        try { return JSON.parse(order['Accounts Approval Scope'] || 'null'); } catch { return null; }
      })();
      const actor = user.fullName || user.username || user.sub || 'System';
      const baseRecord = {
        orderId: body.orderId,
        orderNumber: order['Order Number'] || order['Customer PO No'] || body.orderId,
        customerName: order['Customer Name'] || '',
        division: order['Division'] || '',
        orderDate: order['Order Date'] || '',
        fulfillmentMode: order['Fulfillment Mode'] || '',
        totalOrderAmount: Number(order['Total Order Amount'] || order['Order Value'] || 0),
        updatedBy: actor,
      };

      if (body.action === 'request' && scope?.id) {
        const batchItems = (scope.items || []).map((sel) => {
          const line = afterView.items.find((i) => i.orderItemId === sel.id);
          if (!line) return null;
          const ratio = Number(line.orderedQty) > 0 ? Number(sel.qty) / Number(line.orderedQty) : 1;
          return {
            partNo: line.partNo,
            description: line.description,
            uom: line.uom,
            qty: Number(sel.qty),
            unitPrice: Number(line['Unit Price'] || 0),
            totalAmount: Math.round(Number(line['Total Amount'] || 0) * ratio * 100) / 100,
          };
        }).filter(Boolean);
        const totalShort = afterView.items.reduce((s, i) => s + Number(i.shortQty || 0), 0);
        const remainingNote = totalShort > 0
          ? `${totalShort} qty remains Short / pending procurement. This Accounts batch covers only the selected ${batchItems.reduce((s, i) => s + i.qty, 0)} qty.`
          : '';
        await triggerEmailNotification({
          event: EMAIL_EVENTS.ACCOUNTS_READY,
          orderId: body.orderId,
          previousStage: 'Orders',
          newStage: 'Accounts',
          batchId: scope.id,
          scopeId: scope.id,
          recordData: { ...baseRecord, mode: scope.mode, scopeId: scope.id, scopeTotal: scope.total },
          itemsOverride: batchItems,
          extraDetails: {
            user: actor,
            isPartial: scope.mode === 'Partial',
            batchId: scope.id,
            batchAmount: scope.total,
            remainingNote,
          },
        });
      } else if (body.action === 'approve' && scope?.id) {
        const batchItems = (scope.items || []).map((sel) => {
          const line = afterView.items.find((i) => i.orderItemId === sel.id);
          if (!line) return null;
          const ratio = Number(line.orderedQty) > 0 ? Number(sel.qty) / Number(line.orderedQty) : 1;
          return {
            partNo: line.partNo,
            description: line.description,
            uom: line.uom,
            qty: Number(sel.qty),
            unitPrice: Number(line['Unit Price'] || 0),
            totalAmount: Math.round(Number(line['Total Amount'] || 0) * ratio * 100) / 100,
          };
        }).filter(Boolean);
        await triggerEmailNotification({
          event: EMAIL_EVENTS.INVOICE_READY,
          orderId: body.orderId,
          previousStage: 'Accounts',
          newStage: 'Invoice',
          batchId: scope.id,
          scopeId: scope.id,
          recordData: { ...baseRecord, mode: scope.mode, scopeId: scope.id, scopeTotal: scope.total, paymentType: scope.type },
          itemsOverride: batchItems,
          extraDetails: {
            user: actor,
            isPartial: scope.mode === 'Partial',
            batchId: scope.id,
            batchAmount: scope.total,
            paymentType: scope.type,
          },
        });
      } else if (body.action === 'invoice' && result.invoiceId) {
        const inv = afterView.invoices.find((i) => i['Invoice ID'] === result.invoiceId);
        const invItems = afterView.invoiceItems
          .filter((ii) => ii['Invoice ID'] === result.invoiceId)
          .map((ii) => ({
            partNo: ii['Part No'],
            description: ii.Description,
            uom: ii.UOM,
            qty: Number(ii.Quantity || 0),
            unitPrice: Number(ii['Unit Price'] || 0),
            totalAmount: Number(ii['Total Amount'] || 0),
          }));
        await triggerEmailNotification({
          event: EMAIL_EVENTS.DISPATCH_READY,
          orderId: body.orderId,
          previousStage: 'Invoice',
          newStage: 'Dispatch',
          batchId: result.invoiceId,
          invoiceId: result.invoiceId,
          recordData: {
            ...baseRecord,
            invoiceId: result.invoiceId,
            invoiceNumber: inv?.['Invoice Number'] || result.invoiceId,
            totalInvoiceAmount: Number(inv?.['Total Invoice Amount'] || 0),
          },
          itemsOverride: invItems,
          extraDetails: {
            user: actor,
            isPartial: inv?.['Fulfillment Mode'] === 'Partial',
            batchId: result.invoiceId,
            batchAmount: Number(inv?.['Total Invoice Amount'] || 0),
            invoiceNumber: inv?.['Invoice Number'] || result.invoiceId,
          },
        });
      }
    } catch (emailErr) {
      console.error('[fulfillment] Non-fatal email trigger error:', emailErr.message);
    }
  }
  return result;
}

export function requiredHeaders() { return TAB_SCHEMAS; }
