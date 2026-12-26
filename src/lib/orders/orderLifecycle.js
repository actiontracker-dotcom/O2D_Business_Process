/**
 * Single authoritative Order lifecycle state machine.
 *
 * The lifecycle is stored ONLY in Orders.'Order Status' (Google Sheets).
 * Related modules (Invoice, Payment, Dispatch, Delivery, MR) resolve the
 * current lifecycle through their Order ID — they never own a competing
 * lifecycle status.
 *
 * Forward transitions (normal workflow):
 *   Processing → Material Required → Processing        (stock check: shortage cleared)
 *   Processing → Invoice                               (full stock, no shortage)
 *   Material Required → Invoice
 *   Invoice → Payment → Dispatch → Delivery → Delivered
 *
 * Legacy status (existing records only — no new transitions into it):
 *   Material Available → Invoice | Processing | Cancelled
 *
 * Partial fulfillment re-entry after a delivered batch with remaining qty:
 *   Delivery → Material Required | Processing | Cancelled
 *
 * Terminal states (no further normal transitions):
 *   Delivered, Cancelled, Closed
 *
 * Any non-terminal active state → Cancelled (cancellation only).
 */

import { hasModuleAccess } from '../permissions.js';

export const LIFECYCLE = {
  AVAILABLE: 'Available',
  PROCESSING: 'Processing',
  MATERIAL_REQUIRED: 'Material Required',
  MATERIAL_AVAILABLE: 'Material Available',
  ORDER_TO_COMPANY: 'Order to Company',
  INVOICE: 'Invoice',
  PAYMENT: 'Payment',
  DISPATCH: 'Dispatch',
  DELIVERY: 'Delivery',
  PARTIALLY_DELIVERED: 'Partially Delivered',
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

/**
 * Master Order Status = the ONLY status vocabulary the UI may show for an
 * order, on every module page (Orders / Invoice / Payment / Dispatch /
 * Delivery / Material Request / OTD).
 *
 * `Current Stage` is NOT a second lifecycle — it is derived from this same
 * master status (see stageForStatus). Module record fields (Invoice Status,
 * Payment Status, Dispatch Status, Delivery Status, MR Status) stay in the
 * sheets for backend validation/gating only and are never rendered as the
 * order's lifecycle.
 */
export const MASTER_STATUS_VALUES = Object.values(LIFECYCLE);

/** Canonical tab/filter list — identical on every module page. */
export const LIFECYCLE_TABS = [
  LIFECYCLE.AVAILABLE,
  LIFECYCLE.PROCESSING,
  LIFECYCLE.MATERIAL_REQUIRED,
  LIFECYCLE.ORDER_TO_COMPANY,
  LIFECYCLE.MATERIAL_AVAILABLE,
  LIFECYCLE.INVOICE,
  LIFECYCLE.PAYMENT,
  LIFECYCLE.DISPATCH,
  LIFECYCLE.DELIVERY,
  LIFECYCLE.PARTIALLY_DELIVERED,
  LIFECYCLE.DELIVERED,
  LIFECYCLE.CANCELLED,
  LIFECYCLE.CLOSED,
];

/** Single badge palette for the master status across all pages. */
export const LIFECYCLE_BADGE_CLASS = {
  [LIFECYCLE.AVAILABLE]: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  [LIFECYCLE.PROCESSING]: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  [LIFECYCLE.WON]: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  [LIFECYCLE.MATERIAL_REQUIRED]: 'bg-rose-50 text-rose-700 ring-rose-200',
  [LIFECYCLE.MATERIAL_AVAILABLE]: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  [LIFECYCLE.INVOICE]: 'bg-blue-50 text-blue-700 ring-blue-200',
  [LIFECYCLE.PAYMENT]: 'bg-cyan-50 text-cyan-700 ring-cyan-200',
  [LIFECYCLE.DISPATCH]: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  [LIFECYCLE.DELIVERY]: 'bg-teal-50 text-teal-700 ring-teal-200',
  [LIFECYCLE.PARTIALLY_DELIVERED]: 'bg-purple-100 text-purple-800 ring-purple-300',
  [LIFECYCLE.DELIVERED]: 'bg-emerald-100 text-emerald-800 ring-emerald-300',
  [LIFECYCLE.CANCELLED]: 'bg-rose-50 text-rose-700 ring-rose-200',
  [LIFECYCLE.CLOSED]: 'bg-slate-100 text-slate-600 ring-slate-300',
  'Order to Company': 'bg-amber-50 text-amber-800 ring-amber-200 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
};

/**
 * Display stage derived from the master status — one vocabulary only.
 * Used for the `Current Stage` stored column (backward compatibility) and
 * for any UI that wants a "stage" label.
 */
export function stageForStatus(status) {
  return normalizeLifecycle(status);
}

/** True when a value is one of the master lifecycle statuses. */
export function isMasterStatus(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v) return false;
  return MASTER_STATUS_VALUES.some((s) => s.toLowerCase() === v);
}

/**
 * Shared `?status=` filter for every module list endpoint.
 * Master lifecycle values filter on the ORDER's lifecycle (resolved by the
 * caller); any other value falls back to the module record's own status so
 * legacy API callers keep working unchanged.
 *
 * @param {Array} list - records to filter
 * @param {string} wanted - requested status
 * @param {(row: any) => string} getLifecycle - resolves the master status
 * @param {(row: any) => string} getModuleStatus - reads the module's own field
 */
export function filterByMasterOrLegacyStatus(list, wanted, getLifecycle, getModuleStatus) {
  const w = String(wanted || '').trim().toLowerCase();
  if (!w) return list;
  if (isMasterStatus(w)) {
    return list.filter((row) => String(getLifecycle(row) || '').trim().toLowerCase() === w);
  }
  return list.filter((row) => String(getModuleStatus(row) || '').trim().toLowerCase() === w);
}

/** Statuses where stock check / sync must never rewrite Order Status or stage. */
export const STOCK_CHECK_PROTECTED_STATUSES = new Set([
  LIFECYCLE.DELIVERED,
  LIFECYCLE.CANCELLED,
  LIFECYCLE.CLOSED,
  LIFECYCLE.INVOICE,
  LIFECYCLE.PAYMENT,
  LIFECYCLE.DISPATCH,
  LIFECYCLE.DELIVERY,
  LIFECYCLE.PARTIALLY_DELIVERED,
  LIFECYCLE.WON,
]);

/** Statuses in which an invoice may still be created (first/partial batch). */
export const INVOICEABLE_STATUSES = new Set([
  LIFECYCLE.AVAILABLE,
  LIFECYCLE.PROCESSING,
  LIFECYCLE.MATERIAL_REQUIRED,
  LIFECYCLE.MATERIAL_AVAILABLE,
  LIFECYCLE.WON,
]);

/** Statuses still on the Order/MR (pre-invoice) side of the workflow. */
export const PRE_INVOICE_STATUSES = new Set([
  LIFECYCLE.AVAILABLE,
  LIFECYCLE.PROCESSING,
  LIFECYCLE.MATERIAL_REQUIRED,
  LIFECYCLE.MATERIAL_AVAILABLE,
  LIFECYCLE.ORDER_TO_COMPANY,
  LIFECYCLE.WON,
]);

/**
 * Allowed forward transitions for normal workflow actions.
 * Cancellation is handled separately (any non-terminal → Cancelled).
 */
const FORWARD_TRANSITIONS = {
  [LIFECYCLE.AVAILABLE]: new Set([
    LIFECYCLE.PROCESSING,
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.MATERIAL_AVAILABLE,
    LIFECYCLE.ORDER_TO_COMPANY,
    LIFECYCLE.INVOICE,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.PROCESSING]: new Set([
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.MATERIAL_AVAILABLE,
    LIFECYCLE.ORDER_TO_COMPANY,
    LIFECYCLE.INVOICE,
    LIFECYCLE.PAYMENT, // only via controlled action when already Invoice-stage legacy
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.WON]: new Set([
    LIFECYCLE.PROCESSING,
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.MATERIAL_AVAILABLE,
    LIFECYCLE.ORDER_TO_COMPANY,
    LIFECYCLE.INVOICE,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.MATERIAL_REQUIRED]: new Set([
    LIFECYCLE.AVAILABLE,
    LIFECYCLE.PROCESSING,
    LIFECYCLE.MATERIAL_AVAILABLE,
    LIFECYCLE.ORDER_TO_COMPANY,
    LIFECYCLE.INVOICE,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.ORDER_TO_COMPANY]: new Set([
    LIFECYCLE.AVAILABLE,
    LIFECYCLE.PROCESSING,
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.MATERIAL_AVAILABLE,
    LIFECYCLE.INVOICE,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.MATERIAL_AVAILABLE]: new Set([
    LIFECYCLE.PROCESSING,
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.ORDER_TO_COMPANY,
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
    LIFECYCLE.PARTIALLY_DELIVERED,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.DELIVERY]: new Set([
    LIFECYCLE.PARTIALLY_DELIVERED,
    LIFECYCLE.DELIVERED,
    LIFECYCLE.DISPATCH,
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.PROCESSING,
    LIFECYCLE.CANCELLED,
  ]),
  [LIFECYCLE.PARTIALLY_DELIVERED]: new Set([
    LIFECYCLE.DISPATCH,
    LIFECYCLE.DELIVERY,
    LIFECYCLE.DELIVERED,
    LIFECYCLE.MATERIAL_REQUIRED,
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
  if (hasRemainingInvoiceable) return LIFECYCLE.PROCESSING;
  return LIFECYCLE.PROCESSING;
}

/**
 * UI helper: one next action label per lifecycle status (role decides visibility).
 */
export function nextActionForStatus(status) {
  const s = normalizeLifecycle(status);
  switch (s) {
    case LIFECYCLE.AVAILABLE:
    case LIFECYCLE.PROCESSING:
    case LIFECYCLE.WON:
      return 'Create Invoice or Create MR';
    case LIFECYCLE.MATERIAL_REQUIRED:
      return 'Create MR or Invoice Available';
    case LIFECYCLE.ORDER_TO_COMPANY:
      return 'Order to Company';
    // Legacy records only: no new orders enter this status, but existing ones
    // must still surface their next action so they can be invoiced.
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

/** Roles allowed to perform the primary next action for a status (legacy). */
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

/** Module access required for each action (new module-based permission system). */
export const ACTION_MODULES = {
  createInvoice: 'invoice',
  createMR: 'order',
  sendToPayment: 'invoice',
  verifyPayment: 'payment',
  completeDispatch: 'dispatch',
  createDispatch: 'dispatch',
  completeDelivery: 'delivery',
  cancelOrder: 'order',
};

export function roleCanAct(action, role) {
  const allowed = ACTION_ROLES[action];
  if (!allowed) return false;
  return allowed.includes(role);
}

/**
 * Checks if a user can perform an action based on their module access.
 * @param {string} action - Action key (e.g., 'createInvoice', 'verifyPayment')
 * @param {Object} user - User object with moduleAccess property
 * @returns {boolean}
 */
export function moduleCanAct(action, user) {
  if (!user) return false;
  // Admin (role === 'Admin') has full access
  if (user.role === 'Admin') return true;
  // Check module access
  const requiredModule = ACTION_MODULES[action];
  if (!requiredModule) return false;
  return hasModuleAccess(user, requiredModule);
}

/** Invoice statuses that have progressed past Draft and are eligible to enter Payment. */
export const PAYMENT_ELIGIBLE_INVOICE_STATUSES = new Set([
  'sent',
  'finalized',
  'finalised',
  'approved',
  'issued',
  'confirmed',
  'ready',
  'verified',
]);

/**
 * Evaluates whether an invoice record (optionally scoped by its parent Order lifecycle)
 * is eligible for the Send to Payment / Payment workflow.
 *
 * Draft and Cancelled invoices are never eligible for Payment.
 * When `orderStatus` is provided, the parent order must also be in the `Invoice` stage.
 *
 * @param {object | null | undefined} invoice
 * @param {string} [orderStatus]
 * @returns {{ eligible: boolean, reason: string | null }}
 */
export function evaluateInvoicePaymentEligibility(invoice, orderStatus = '') {
  if (!invoice) {
    return { eligible: false, reason: 'Invoice record is required before sending to Payment.' };
  }

  const rawStatus = String(invoice.invoiceStatus ?? invoice['Invoice Status'] ?? '').trim();
  const normalizedInvStatus = rawStatus.toLowerCase() || 'draft';

  if (normalizedInvStatus === 'cancelled' || normalizedInvStatus === 'canceled') {
    return { eligible: false, reason: 'Cannot send a cancelled Invoice to Payment' };
  }

  if (normalizedInvStatus === 'draft') {
    return {
      eligible: false,
      reason: 'Draft invoice cannot be sent to Payment. Finalize or approve the invoice first.',
    };
  }

  if (!PAYMENT_ELIGIBLE_INVOICE_STATUSES.has(normalizedInvStatus)) {
    return {
      eligible: false,
      reason: `Invoice with status "${rawStatus}" is not eligible for Payment.`,
    };
  }

  if (orderStatus) {
    const lifecycle = normalizeLifecycle(orderStatus);
    if (isTerminal(lifecycle)) {
      return { eligible: false, reason: `Order is ${lifecycle}` };
    }
    if (lifecycle !== LIFECYCLE.INVOICE) {
      return {
        eligible: false,
        reason: `Order must be in Invoice stage before sending to Payment (current status: ${lifecycle}).`,
      };
    }
  }

  return { eligible: true, reason: null };
}

/**
 * Boolean convenience wrapper around `evaluateInvoicePaymentEligibility`.
 *
 * @param {object | null | undefined} invoice
 * @param {string} [orderStatus]
 * @returns {boolean}
 */
export function isInvoiceEligibleForPayment(invoice, orderStatus = '') {
  return evaluateInvoicePaymentEligibility(invoice, orderStatus).eligible;
}
