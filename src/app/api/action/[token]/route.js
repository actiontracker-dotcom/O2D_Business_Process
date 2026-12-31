export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getSessionFromCookies } from '@/lib/auth';
import { findUserById } from '@/lib/users/usersService';
import { hasModuleAccess } from '@/lib/permissions';
import { verifyActionToken } from '@/lib/email/actionTokens';
import { EMAIL_EVENTS } from '@/lib/email/emailEvents';
import { getRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { parseTransporter, serializeTransporter } from '@/lib/dispatch/transportMeta.mjs';
import { FulfillmentError } from '@/lib/fulfillment/model.mjs';
import { RuleError } from '@/lib/accounts/rules.mjs';

function json(data, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function sameOriginCheck(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true; // Non-browser or same-origin fetch without Origin header
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function authorizeActionRequest(token) {
  const verified = verifyActionToken(token);
  if (!verified.valid) {
    return { ok: false, status: verified.expired ? 410 : 400, error: verified.error, expired: verified.expired };
  }

  const session = getSessionFromCookies();
  if (!session) {
    return { ok: false, status: 401, requiresLogin: true, error: 'Please sign in to access this workflow action.' };
  }

  const p = verified.payload;
  const sessionUserId = String(session.userId || session.sub || '').trim();
  const sessionEmail = String(session.email || '').trim().toLowerCase();
  const tokenUserId = String(p.userId || '').trim();
  const tokenEmail = String(p.email || '').trim().toLowerCase();

  // Reject forwarded email links opened by a different user account
  const isSameUser = (tokenUserId && sessionUserId === tokenUserId) || (tokenEmail && sessionEmail === tokenEmail);
  if (!isSameUser) {
    return {
      ok: false,
      status: 403,
      error: 'This action link is bound to a different authorized user account. Forwarded links cannot be submitted.',
    };
  }

  // Revalidate live status & module permission from Users sheet
  const liveUser = await findUserById(sessionUserId).catch(() => null);
  if (!liveUser || String(liveUser.status || '').trim().toLowerCase() !== 'active') {
    return { ok: false, status: 403, error: 'Your user account is inactive or no longer exists.' };
  }
  if (!hasModuleAccess(liveUser, p.module)) {
    return { ok: false, status: 403, error: `You no longer have "${p.module}" module access to perform this action.` };
  }

  return {
    ok: true,
    payload: p,
    user: {
      sub: liveUser.userId,
      userId: liveUser.userId,
      username: liveUser.username,
      fullName: liveUser.fullName,
      email: liveUser.email,
      role: liveUser.role,
      moduleAccess: liveUser.moduleAccess,
    },
  };
}

function makeOperationId(jti, actionName) {
  const safe = `${jti}_${actionName}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return safe.length >= 12 ? safe : `ACT_${safe}_OP`.slice(0, 96);
}

async function buildActionContext(payload) {
  const { readTransaction } = await import('@/lib/fulfillment/service');
  const { fulfillmentView } = await import('@/lib/fulfillment/model.mjs');
  const tx = await readTransaction();
  const orderRow = tx.db.Orders.find((o) => o['Order ID'] === payload.orderId);
  if (!orderRow) return { found: false, error: 'Order not found.' };

  const view = fulfillmentView(tx.db, payload.orderId);
  const scope = (() => {
    try { return JSON.parse(orderRow['Accounts Approval Scope'] || 'null'); } catch { return null; }
  })();
  const accountsRec = (() => {
    try { return JSON.parse(orderRow['Accounts Record'] || 'null'); } catch { return null; }
  })();
  const isScoped = Boolean(orderRow['Fulfillment Mode'] && scope);
  const orderSummary = {
    orderId: payload.orderId,
    orderNumber: orderRow['Order Number'] || orderRow['Customer PO No'] || payload.orderId,
    customerName: orderRow['Customer Name'] || '',
    division: orderRow['Division'] || '',
    orderDate: orderRow['Order Date'] || '',
    orderStatus: orderRow['Order Status'] || '',
    paymentTerms: orderRow['Payment Terms'] || '',
    fulfillmentMode: orderRow['Fulfillment Mode'] || '',
    totalOrderAmount: Number(orderRow['Total Order Amount'] || orderRow['Order Value'] || 0),
  };

  let actionable = true;
  let completedReason = '';
  let batch = { id: payload.batchId || '', amount: orderSummary.totalOrderAmount, isPartial: false, items: [] };
  let extra = {};

  if (payload.phase === EMAIL_EVENTS.ORDER_WON) {
    const eligible = view.items.filter((i) => Number(i.eligibleInvoiceQty) > 0);
    const hasPendingScope = scope && ['Pending Verification', 'Approved'].includes(scope.status);
    if (['Cancelled', 'Closed', 'Delivered'].includes(orderSummary.orderStatus)) {
      actionable = false;
      completedReason = `Order is already ${orderSummary.orderStatus}.`;
    } else if (hasPendingScope || accountsRec?.status === 'Pending Verification') {
      actionable = false;
      completedReason = 'This order/batch has already been submitted to Accounts.';
    } else if (eligible.length === 0) {
      actionable = false;
      completedReason = 'No reserved uninvoiced quantity is currently eligible to send to Accounts.';
    }
    batch = {
      id: payload.batchId || 'NEW',
      isPartial: eligible.some((i) => Number(i.shortQty) > 0) || eligible.length < view.items.length,
      amount: orderSummary.totalOrderAmount,
      items: view.items.map((i) => ({
        orderItemId: i.orderItemId,
        partNo: i.partNo,
        description: i.description,
        uom: i.uom,
        orderedQty: i.orderedQty,
        reservedQty: i.reservedQty,
        shortQty: i.shortQty,
        eligibleQty: i.eligibleInvoiceQty,
        qty: i.eligibleInvoiceQty,
        unitPrice: Number(i['Unit Price'] || 0),
        totalAmount: Number(i['Total Amount'] || 0),
      })),
    };
  } else if (payload.phase === EMAIL_EVENTS.ACCOUNTS_READY) {
    if (isScoped) {
      const sameScope = !payload.scopeId || scope.id === payload.scopeId;
      if (!sameScope || scope.status !== 'Pending Verification') {
        actionable = false;
        completedReason = sameScope
          ? `Accounts verification already completed (${scope.status}).`
          : 'A newer fulfillment batch is currently active on this order.';
      }
      const batchItems = (scope.items || []).map((sel) => {
        const line = view.items.find((i) => i.orderItemId === sel.id);
        if (!line) return null;
        const ratio = Number(line.orderedQty) > 0 ? Number(sel.qty) / Number(line.orderedQty) : 1;
        return {
          orderItemId: line.orderItemId,
          partNo: line.partNo,
          description: line.description,
          uom: line.uom,
          qty: Number(sel.qty),
          unitPrice: Number(line['Unit Price'] || 0),
          totalAmount: Math.round(Number(line['Total Amount'] || 0) * ratio * 100) / 100,
        };
      }).filter(Boolean);
      batch = {
        id: scope.id,
        isPartial: scope.mode === 'Partial',
        amount: Number(scope.total || 0),
        items: batchItems,
      };
      extra = {
        scoped: true,
        paymentType: scope.type || 'Immediate Payment',
        balance: Number(scope.total || 0),
        remainingShortQty: view.items.reduce((s, i) => s + Number(i.shortQty || 0), 0),
      };
    } else {
      if (!accountsRec || accountsRec.status !== 'Pending Verification') {
        actionable = false;
        completedReason = `Accounts status is currently ${accountsRec?.status || 'not pending'}.`;
      }
      batch = {
        id: 'FULL',
        isPartial: false,
        amount: orderSummary.totalOrderAmount,
        items: view.items.map((i) => ({
          orderItemId: i.orderItemId,
          partNo: i.partNo,
          description: i.description,
          uom: i.uom,
          qty: i.orderedQty,
          unitPrice: Number(i['Unit Price'] || 0),
          totalAmount: Number(i['Total Amount'] || 0),
        })),
      };
      extra = {
        scoped: false,
        paymentType: accountsRec?.type || 'Immediate Payment',
        balance: orderSummary.totalOrderAmount,
        remainingShortQty: 0,
      };
    }
  } else if (payload.phase === EMAIL_EVENTS.INVOICE_READY) {
    if (isScoped) {
      if ((payload.scopeId && scope.id !== payload.scopeId) || scope.status !== 'Approved') {
        actionable = false;
        completedReason = scope.status === 'Invoiced'
          ? `Invoice already generated for this batch (${scope.invoiceId || ''}).`
          : `Batch status is ${scope.status}, not awaiting invoice.`;
      }
      const batchItems = (scope.items || []).map((sel) => {
        const line = view.items.find((i) => i.orderItemId === sel.id);
        if (!line) return null;
        const ratio = Number(line.orderedQty) > 0 ? Number(sel.qty) / Number(line.orderedQty) : 1;
        return {
          orderItemId: line.orderItemId,
          partNo: line.partNo,
          description: line.description,
          uom: line.uom,
          qty: Number(sel.qty),
          unitPrice: Number(line['Unit Price'] || 0),
          totalAmount: Math.round(Number(line['Total Amount'] || 0) * ratio * 100) / 100,
        };
      }).filter(Boolean);
      batch = { id: scope.id, isPartial: scope.mode === 'Partial', amount: Number(scope.total || 0), items: batchItems };
      extra = { scoped: true, paymentType: scope.type || '', due: scope.due || '', approvedBy: scope.approvedBy || '' };
    } else {
      if (!accountsRec || accountsRec.status !== 'Approved' || accountsRec.invoiceId) {
        actionable = false;
        completedReason = accountsRec?.invoiceId
          ? `Invoice already generated (${accountsRec.invoiceId}).`
          : 'Order is not currently awaiting invoice generation.';
      }
      batch = {
        id: 'FULL',
        isPartial: false,
        amount: orderSummary.totalOrderAmount,
        items: view.items.map((i) => ({
          orderItemId: i.orderItemId,
          partNo: i.partNo,
          description: i.description,
          uom: i.uom,
          qty: i.orderedQty,
          unitPrice: Number(i['Unit Price'] || 0),
          totalAmount: Number(i['Total Amount'] || 0),
        })),
      };
      extra = { scoped: false, paymentType: accountsRec?.type || '', due: accountsRec?.due || '', approvedBy: accountsRec?.approvedBy || '' };
    }
  } else if (payload.phase === EMAIL_EVENTS.DISPATCH_READY) {
    const inv = view.invoices.find((i) => i['Invoice ID'] === payload.invoiceId) || view.invoices[view.invoices.length - 1];
    if (!inv || /^(cancelled|canceled)$/i.test(String(inv['Invoice Status'] || ''))) {
      actionable = false;
      completedReason = 'Active invoice not found for this dispatch action.';
    } else {
      const invId = inv['Invoice ID'];
      const invItems = view.invoiceItems
        .filter((ii) => ii['Invoice ID'] === invId)
        .map((ii) => {
          const already = Number(view.invoiceDispatch[ii['Invoice Item ID']] || 0);
          const remaining = Math.max(0, Number(ii.Quantity || 0) - already);
          return {
            invoiceItemId: ii['Invoice Item ID'],
            orderItemId: ii['Order Item ID'],
            partNo: ii['Part No'],
            description: ii.Description,
            uom: ii.UOM,
            qty: Number(ii.Quantity || 0),
            remainingQty: remaining,
            unitPrice: Number(ii['Unit Price'] || 0),
            totalAmount: Number(ii['Total Amount'] || 0),
          };
        });
      const pendingQty = invItems.reduce((s, i) => s + i.remainingQty, 0);
      if (invId.startsWith('FI-') && pendingQty <= 0) {
        actionable = false;
        completedReason = 'All quantities on this invoice batch have already been dispatched.';
      }
      batch = {
        id: invId,
        isPartial: inv['Fulfillment Mode'] === 'Partial',
        amount: Number(inv['Total Invoice Amount'] || 0),
        items: invItems,
      };
      extra = { invoiceId: invId, invoiceNumber: inv['Invoice Number'] || invId, isFulfillmentInvoice: invId.startsWith('FI-') };
    }
  } else if (payload.phase === EMAIL_EVENTS.DELIVERY_READY) {
    const disp = view.dispatches.find((d) => d['Dispatch ID'] === payload.dispatchId);
    if (!disp || /^(cancelled|canceled|reversed)$/i.test(String(disp['Dispatch Status'] || ''))) {
      actionable = false;
      completedReason = 'Active dispatch batch not found.';
    } else {
      const parsedT = parseTransporter(disp.Transporter);
      const dispItems = view.dispatchItems
        .filter((di) => di['Dispatch ID'] === payload.dispatchId && !/^(cancelled|canceled|reversed)$/i.test(String(di.Status || '')))
        .map((di) => {
          const received = Number(view.pendingReceipts[di['Dispatch Item ID']] || 0);
          const remaining = Math.max(0, Number(di['Dispatched Qty'] || 0) - received);
          return {
            dispatchItemId: di['Dispatch Item ID'],
            partNo: di['Part No'],
            description: di.Description,
            uom: di.UOM,
            qty: Number(di['Dispatched Qty'] || 0),
            remainingQty: remaining,
          };
        });
      const totalRemaining = dispItems.reduce((s, i) => s + i.remainingQty, 0);
      if (dispItems.length > 0 && totalRemaining <= 0) {
        actionable = false;
        completedReason = 'Delivery & POD have already been recorded for this dispatch batch.';
      }
      batch = {
        id: payload.dispatchId,
        isPartial: payload.dispatchId.startsWith('FD-'),
        amount: orderSummary.totalOrderAmount,
        items: dispItems,
      };
      extra = {
        dispatchId: payload.dispatchId,
        transporter: parsedT.name,
        transportPayBy: parsedT.payBy,
        transportAmount: parsedT.amount,
        lrNumber: disp['LR Number'] || '',
        vehicleNumber: disp['Vehicle Number'] || '',
        dispatchAddress: disp['Dispatch Address'] || '',
        dispatchDate: disp['Dispatch Date'] || '',
      };
    }
  }

  return { found: true, order: orderSummary, batch, extra, actionable, completedReason, isScoped };
}

/**
 * STRICTLY READ-ONLY GET endpoint.
 * Opening/previewing an email link NEVER mutates any business record.
 */
export async function GET(_request, { params }) {
  const auth = await authorizeActionRequest(params.token);
  if (!auth.ok) {
    return json({ error: auth.error, requiresLogin: Boolean(auth.requiresLogin), expired: Boolean(auth.expired) }, auth.status);
  }
  try {
    const context = await buildActionContext(auth.payload);
    if (!context.found) return json({ error: context.error }, 404);
    return json({
      phase: auth.payload.phase,
      module: auth.payload.module,
      user: { fullName: auth.user.fullName, email: auth.user.email, role: auth.user.role },
      ...context,
    });
  } catch (err) {
    return json({ error: err.message || 'Failed to load action details.' }, 500);
  }
}

/**
 * EXPLICIT POST endpoint for authenticated, token-bound workflow submission.
 * Reuses existing backend services & Operation ID idempotency.
 */
export async function POST(request, { params }) {
  if (!sameOriginCheck(request)) {
    return json({ error: 'Cross-origin submission rejected.' }, 403);
  }
  const auth = await authorizeActionRequest(params.token);
  if (!auth.ok) {
    return json({ error: auth.error, requiresLogin: Boolean(auth.requiresLogin), expired: Boolean(auth.expired) }, auth.status);
  }

  const p = auth.payload;
  const user = auth.user;
  const body = await request.json().catch(() => ({}));
  const actorLabel = user.fullName || user.username || user.userId;

  try {
    const context = await buildActionContext(p);
    if (!context.found) return json({ error: context.error }, 404);
    if (!context.actionable) {
      return json({ error: context.completedReason || 'This action has already been completed or is no longer valid.', alreadyCompleted: true }, 409);
    }

    if (p.phase === EMAIL_EVENTS.ORDER_WON) {
      const { transact } = await import('@/lib/accounts/service');
      const { mutateFulfillment } = await import('@/lib/fulfillment/service');
      const opId = makeOperationId(p.jti, 'send');
      if (body.mode === 'Partial') {
        const items = Array.isArray(body.items) ? body.items.filter((i) => Number(i.qty) > 0) : [];
        if (!items.length) return json({ error: 'Select at least one item quantity.' }, 400);
        const res = await mutateFulfillment({
          action: 'request',
          orderId: p.orderId,
          operationId: opId,
          mode: 'Partial',
          deliveryTermsConfirmed: Boolean(body.deliveryTermsConfirmed),
          items: items.map((i) => ({ id: i.id, qty: Number(i.qty) })),
        }, user);
        return json({ success: true, message: 'Selected batch submitted to Accounts.', result: res, nextHref: `/orders/${encodeURIComponent(p.orderId)}` });
      }
      const res = await transact({ action: 'send', orderId: p.orderId, operationId: opId }, user);
      return json({ success: true, message: 'Order sent to Accounts for verification.', result: res, nextHref: `/accounts` });
    }

    if (p.phase === EMAIL_EVENTS.ACCOUNTS_READY) {
      const allowed = ['approve', 'hold', 'reject'];
      const act = String(body.action || '').trim().toLowerCase();
      if (!allowed.includes(act)) return json({ error: 'Invalid Accounts action.' }, 400);
      const { transact } = await import('@/lib/accounts/service');
      const res = await transact({
        action: act,
        orderId: p.orderId,
        operationId: makeOperationId(p.jti, act),
        type: body.type,
        mode: body.mode,
        date: body.date,
        amount: body.amount,
        reference: body.reference,
        due: body.due,
        remarks: body.remarks,
      }, user);
      return json({
        success: true,
        message: act === 'approve'
          ? 'Approved and moved to Invoice Queue.'
          : act === 'hold'
            ? 'Order/batch placed on Hold.'
            : 'Order/batch rejected.',
        result: res,
        nextHref: act === 'approve' ? '/invoices' : '/accounts',
      });
    }

    if (p.phase === EMAIL_EVENTS.INVOICE_READY) {
      if (context.isScoped) {
        const { mutateFulfillment } = await import('@/lib/fulfillment/service');
        const res = await mutateFulfillment({
          action: 'invoice',
          orderId: p.orderId,
          operationId: makeOperationId(p.jti, 'invoice'),
        }, user);
        return json({
          success: true,
          message: 'Invoice generated and sent to Dispatch.',
          result: res,
          nextHref: res?.invoiceId ? `/invoices/${encodeURIComponent(res.invoiceId)}` : '/invoices',
        });
      }
      const { createInvoice } = await import('@/lib/invoices/invoicesService');
      const res = await createInvoice(p.orderId, user);
      if (res?.invoiceId) {
        const { triggerEmailNotification } = await import('@/lib/email/emailService');
        await triggerEmailNotification({
          event: EMAIL_EVENTS.DISPATCH_READY,
          orderId: p.orderId,
          previousStage: 'Invoice',
          newStage: 'Dispatch',
          batchId: res.invoiceId,
          invoiceId: res.invoiceId,
          recordData: { invoiceId: res.invoiceId, invoiceNumber: res.invoiceNumber || res.invoiceId, totalInvoiceAmount: Number(res.totalInvoiceAmount || 0) },
          extraDetails: { user: actorLabel, batchId: res.invoiceId, invoiceNumber: res.invoiceNumber || res.invoiceId },
        });
      }
      return json({
        success: true,
        message: 'Invoice generated successfully.',
        result: res,
        nextHref: res?.invoiceId ? `/invoices/${encodeURIComponent(res.invoiceId)}` : '/invoices',
      });
    }

    if (p.phase === EMAIL_EVENTS.DISPATCH_READY) {
      const invId = p.invoiceId || context.extra?.invoiceId;
      if (!invId) return json({ error: 'Invoice ID missing for dispatch.' }, 400);
      const serialized = serializeTransporter({
        name: body.transporter || '',
        payBy: body.transportPayBy || '',
        amount: body.transportAmount,
      });
      if (String(invId).startsWith('FI-')) {
        const { mutateFulfillment } = await import('@/lib/fulfillment/service');
        const selected = Array.isArray(body.items) ? body.items.filter((i) => Number(i.qty) > 0) : [];
        if (!selected.length) return json({ error: 'Enter at least one item quantity to dispatch.' }, 400);
        const res = await mutateFulfillment({
          action: 'dispatch',
          orderId: p.orderId,
          invoiceId: invId,
          operationId: makeOperationId(p.jti, 'dispatch'),
          transporter: serialized,
          vehicle: body.vehicleNumber || '',
          lr: body.lrNumber || '',
          address: body.dispatchAddress || '',
          reason: body.remark || '',
          items: selected.map((i) => ({ id: i.id, qty: Number(i.qty), location: i.location || 'A RAIPUR' })),
        }, user);
        if (res?.dispatchId && (body.transporter || body.lrNumber || body.vehicleNumber)) {
          const { saveFulfillmentDispatchDetails } = await import('@/lib/dispatch/dispatchService');
          await saveFulfillmentDispatchDetails(res.dispatchId, {
            Transporter: serialized,
            transportPayBy: body.transportPayBy || '',
            transportAmount: body.transportAmount,
            'LR Number': body.lrNumber || '',
            'Vehicle Number': body.vehicleNumber || '',
            'Dispatch Date': body.dispatchDate || '',
            'Dispatch Address': body.dispatchAddress || '',
            Remark: body.remark || '',
          }, actorLabel);
        }
        return json({
          success: true,
          message: 'Dispatch confirmed and moved to Delivery.',
          result: res,
          nextHref: res?.dispatchId ? `/dispatch/${encodeURIComponent(res.dispatchId)}` : '/dispatch',
        });
      }
      return json({ error: 'Legacy dispatch must be completed from the Dispatch page.' }, 400);
    }

    if (p.phase === EMAIL_EVENTS.DELIVERY_READY) {
      if (!String(body.receivedBy || '').trim()) {
        return json({ error: 'Received By is required.' }, 400);
      }
      if (!String(body.podNumber || '').trim() && !String(body.podFile || '').trim()) {
        return json({ error: 'POD Number or POD File reference is required.' }, 400);
      }
      const { createDelivery } = await import('@/lib/delivery/deliveryService');
      const items = Array.isArray(body.items) ? body.items.filter((i) => Number(i.qty) > 0) : [];
      const res = await createDelivery({
        dispatchId: p.dispatchId,
        receivedBy: String(body.receivedBy).trim(),
        receiverContact: String(body.receiverContact || '').trim(),
        podNumber: String(body.podNumber || '').trim(),
        podFile: String(body.podFile || '').trim(),
        deliveryRemark: String(body.deliveryRemark || '').trim(),
        items,
        operationId: makeOperationId(p.jti, 'delivery'),
      }, actorLabel);
      return json({
        success: true,
        message: 'Delivery & POD recorded successfully.',
        result: res,
        nextHref: res?.deliveryId ? `/delivery/${encodeURIComponent(res.deliveryId)}` : '/delivery',
      });
    }

    return json({ error: `Unsupported action phase: ${p.phase}` }, 400);
  } catch (err) {
    if (err instanceof FulfillmentError) return json({ error: err.message }, err.status || 409);
    if (err instanceof RuleError) return json({ error: err.message }, 400);
    if (err?.status === 409) return json({ error: err.message }, 409);
    return json({ error: err.message || 'Failed to process action.' }, 500);
  }
}
