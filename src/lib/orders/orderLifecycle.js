/**
 * Single authoritative Order lifecycle state machine.
 *
 * The lifecycle is stored ONLY in Orders.'Order Status' (Google Sheets).
 * Related modules (Invoice, Payment, Dispatch, Delivery, MR) resolve the
 * current lifecycle through their Order ID — they never own a competing
 * lifecycle status.
 *
 * Forward transitions (normal workflow):
 *   Processing → Material Required → Material Available → Invoice
 *   Processing → Invoice                    (full stock, no shortage)
 *   Material Available → Invoice
 *   Invoice → Payment → Dispatch → Delivery → Delivered
 *
 * Partial fulfillment re-entry after a delivered batch with remaining qty:
 *   Delivery → Material Required | Processing | Material Available
 *
 * Terminal states (no further normal transitions):
 *   Delivered, Cancelled, Closed
 *
 * Any non-terminal active state → Cancelled (cancellation only).
 */

export const LIFECYCLE = {
  PROCESSING: 'Processing',
  MATERIAL_REQUIRED: 'Material Required',
  MATERIAL_AVAILABLE: 'Material Available',
  INVOICE: 'Invoice',
  PAYMENT: 'Payment',
  DISPATCH: 'Dispatch',
  DELIVERY: 'Delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  // Legacy terminal kept for existing data / Close Order flow
  CLOSED: 'Closed',
  // Legacy business value from Customers pipeline — treated as active pre-invoice
  WON: 'Won',
};

export const TERMINAL_STATUSES = new Set([
  LIFECYCLE.DELIVERED,
  LIFECYCLE.CANCELLED,
  LIFECYCLE.CLOSED,
]);

/** Statuses where stock check / sync must never rewrite Order Status or stage. */
export const STOCK_CHECK_PROTECTED_STATUSES = new Set([
  LIFECYCLE.DELIVERED,
  LIFECYCLE.CANCELLED,
  LIFECYCLE.CLOSED,
  LIFECYCLE.INVOICE,
  LIFECYCLE.PAYMENT,
  LIFECYCLE.DISPATCH,
  LIFECYCLE.DELIVERY,
  LIFECYCLE.WON,
]);

/** Statuses in which an invoice may still be created (first/partial batch). */
export const INVOICEABLE_STATUSES = new Set([
  LIFECYCLE.PROCESSING,
  LIFECYCLE.MATERIAL_REQUIRED,
  LIFECYCLE.MATERIAL_AVAILABLE,
  LIFECYCLE.WON,
  LIFECYCLE.PROCESSING,
]);

/** Statuses still on the Order/MR (pre-invoice) side of the workflow. */
export const PRE_INVOICE_STATUSES = new Set([
  LIFECYCLE.PROCESSING,
  LIFECYCLE.MATERIAL_REQUIRED,
  LIFECYCLE.MATERIAL_AVAILABLE,
  LIFECYCLE.WON,
]);

/**
 * Allowed forward transitions for normal workflow actions.
 * Cancellation is handled separately (any non-terminal → Cancelled).
 */
const FORWARD_TRANSITIONS = {
  [LIFECYCLE.PROCESSING]: new Set([
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.MATERIAL_AVAILABLE,
    LIFECYCLE.INVOICE,
    LIFECYCLE.PAYMENT, // only via controlled action when already Invoice-stage legacy
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.WON]: new Set([
    LIFECYCLE.PROCESSING,
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.MATERIAL_AVAILABLE,
    LIFECYCLE.INVOICE,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.MATERIAL_REQUIRED]: new Set([
    LIFECYCLE.MATERIAL_AVAILABLE,
    LIFECYCLE.PROCESSING,
    LIFECYCLE.INVOICE,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.MATERIAL_AVAILABLE]: new Set([
    LIFECYCLE.PROCESSING,
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.INVOICE,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.INVOICE]: new Set([
    LIFECYCLE.PAYMENT,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.PAYMENT]: new Set([
    LIFECYCLE.DISPATCH,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.DISPATCH]: new Set([
    LIFECYCLE.DELIVERY,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.DELIVERY]: new Set([
    LIFECYCLE.DELIVERED,
    // Partial batch complete with remaining work — re-enter order side
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.MATERIAL_AVAILABLE,
    LIFECYCLE.PROCESSING,
    LIFECYCLE.CANCELLED,
  ]),
  // Terminal — no outgoing normal transitions
  [LIFECYCLE.DELIVERED]: new Set(),
  [LIFECYCLE.CANCELLED]: new Set(),
  [LIFECYCLE.CLOSED]: new Set(),
};

export function normalizeLifecycle(status) {
  const s = String(status || '').trim();
  if (!s) return LIFECYCLE.PROCESSING;
  const lower = s.toLowerCase();
  const values = Object.values(LIFECYCLE);
  const match = values.find((v) => v.toLowerCase() === lower);
  return match || s;
}

export function isTerminal(status) {
  return TERMINAL_STATUSES.has(normalizeLifecycle(status));
}

export function isStockCheckProtected(status) {
  return STOCK_CHECK_PROTECTED_STATUSES.has(normalizeLifecycle(status));
}

export function canTransition(fromStatus, toStatus) {
  const from = normalizeLifecycle(fromStatus);
  const to = normalizeLifecycle(toStatus);
  if (from === to) return true;
  const allowed = FORWARD_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.has(to);
}

/**
 * Validates a lifecycle move. Returns { ok, error }.
 * Cancellation: allowed from any non-terminal state.
 */
export function assertTransition(fromStatus, toStatus) {
  const from = normalizeLifecycle(fromStatus);
  const to = normalizeLifecycle(toStatus);

  if (from === to) return { ok: true, error: null };

  if (isTerminal(from)) {
    return {
      ok: false,
      error: `Order is ${from} (terminal) and cannot move to ${to}.`,
    };
  }

  if (to === LIFECYCLE.CANCELLED) {
    if (isTerminal(from)) {
      return { ok: false, error: `Order is already ${from}.` };
    }
    return { ok: true, error: null };
  }

  if (!canTransition(from, to)) {
    return {
      ok: false,
      error: `Invalid status transition: ${from} → ${to}.`,
    };
  }
  return { ok: true, error: null };
}

/**
 * Derives the next lifecycle status after a completed delivery, supporting
 * partial fulfillment (remaining qty re-enters the order side).
 *
 * @param {number} totalOrdered - sum of ordered qty across items
 * @param {number} totalDelivered - sum of delivered qty across items/order
 * @param {boolean} hasRemainingShortage - remaining uninvoiced qty has shortage
 * @param {boolean} hasRemainingInvoiceable - remaining uninvoiced qty is available
 */
export function lifecycleAfterDelivery({ totalOrdered, totalDelivered, hasRemainingShortage, hasRemainingInvoiceable }) {
  const ordered = totalOrdered || 0;
  const delivered = totalDelivered || 0;
  if (ordered > 0 && delivered + 0.0001 >= ordered) {
    return LIFECYCLE.DELIVERED;
  }
  if (hasRemainingShortage) return LIFECYCLE.MATERIAL_REQUIRED;
  if (hasRemainingInvoiceable) return LIFECYCLE.MATERIAL_AVAILABLE;
  return LIFECYCLE.PROCESSING;
}

/**
 * UI helper: one next action label per lifecycle status (role decides visibility).
 */
export function nextActionForStatus(status) {
  const s = normalizeLifecycle(status);
  switch (s) {
    case LIFECYCLE.PROCESSING:
    case LIFECYCLE.WON:
      return 'Create Invoice or Create MR';
    case LIFECYCLE.MATERIAL_REQUIRED:
      return 'Create MR or Invoice Available';
    case LIFECYCLE.MATERIAL_AVAILABLE:
      return 'Create Invoice';
    case LIFECYCLE.INVOICE:
      return 'Send to Payment';
    case LIFECYCLE.PAYMENT:
      return 'Verify Payment';
    case LIFECYCLE.DISPATCH:
      return 'Complete Dispatch';
    case LIFECYCLE.DELIVERY:
      return 'Complete Delivery';
    case LIFECYCLE.DELIVERED:
      return 'Completed';
    case LIFECYCLE.CANCELLED:
      return 'Cancelled';
    case LIFECYCLE.CLOSED:
      return 'Closed';
    default:
      return '';
  }
}

/** Roles allowed to perform the primary next action for a status. */
export const ACTION_ROLES = {
  createInvoice: ['Admin', 'Order'],
  createMR: ['Admin', 'Order'],
  sendToPayment: ['Admin', 'Invoice'],
  verifyPayment: ['Admin', 'Accounts'],
  completeDispatch: ['Admin', 'Logistics'],
  createDispatch: ['Admin', 'Logistics'],
  completeDelivery: ['Admin', 'Logistics'],
  cancelOrder: ['Admin', 'Order'],
};

export function roleCanAct(action, role) {
  const allowed = ACTION_ROLES[action];
  if (!allowed) return false;
  return allowed.includes(role);
}
