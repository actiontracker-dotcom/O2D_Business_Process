/**
 * Order Tracking Timeline Configuration
 *
 * Centralized tracker configuration and timeline calculation logic.
 * This module visualizes the existing Order lifecycle — it does NOT
 * modify or replace the existing lifecycle/state-machine.
 *
 * The tracker maps the existing Order Statuses to visual tracker stages.
 */

import {
  LIFECYCLE,
  normalizeLifecycle,
  isTerminal,
  lifecycleAfterDelivery,
} from './orderLifecycle.js';

/**
 * Tracker stage definitions.
 * Each stage maps to existing Order lifecycle statuses and data sources.
 * The tracker stages are visual representations — they do not create new
 * lifecycle statuses.
 */
export const TRACKER_STAGES = [
  {
    key: 'placed',
    label: 'Order Placed',
    shortLabel: 'Placed',
    // Order Placed: when order is first created
    // Maps to: Processing, Won (initial statuses)
    statuses: [LIFECYCLE.PROCESSING, LIFECYCLE.WON],
    // Date source: Orders.Created Date / Orders.Order Date
    dateSource: 'orderCreated',
    order: 1,
  },
  {
    key: 'stockCheck',
    label: 'Stock Check',
    shortLabel: 'Stock Check',
    // Stock Check: when stock has been checked (Fulfillment Type populated)
    // Maps to: Processing, Material Required, Order to Company, Material Available
    statuses: [LIFECYCLE.PROCESSING, LIFECYCLE.MATERIAL_REQUIRED, LIFECYCLE.ORDER_TO_COMPANY, LIFECYCLE.MATERIAL_AVAILABLE],
    // Date source: Activity_Log 'Stock Checked' / 'Stock Re-checked' entry
    // (real persisted event timestamp — the sheets store no dedicated column)
    dateSource: 'stockChecked',
    order: 2,
  },
  {
    key: 'orderToCompany',
    label: 'Order to Company',
    shortLabel: 'Order to Co.',
    statuses: [LIFECYCLE.ORDER_TO_COMPANY],
    dateSource: 'orderToCompanyDate',
    order: 2.5,
  },
  {
    key: 'materialReady',
    label: 'Material Ready',
    shortLabel: 'Material Ready',
    // Material Ready: all items have full stock available
    // Maps to: Available, Material Available (and Processing with full stock)
    statuses: [LIFECYCLE.AVAILABLE, LIFECYCLE.MATERIAL_AVAILABLE],
    // Also completed if Processing + all items Full Stock
    altStatuses: [LIFECYCLE.PROCESSING],
    // Date source: Order.reconciledAt or Activity_Log entry where the order moved to Available
    dateSource: 'materialReady',
    order: 3,
  },
  {
    key: 'payment',
    label: 'Payment Verified',
    shortLabel: 'Payment',
    // Payment Verified: payment verified/cleared in Accounts before invoicing
    statuses: [
      LIFECYCLE.PAYMENT,
      LIFECYCLE.INVOICE,
      LIFECYCLE.DISPATCH,
      LIFECYCLE.DELIVERY,
      LIFECYCLE.DELIVERED,
      LIFECYCLE.CLOSED,
    ],
    // Date source: Payments.Verification Date (verified/cleared payment)
    dateSource: 'paymentVerifiedDate',
    order: 4,
  },
  {
    key: 'invoice',
    label: 'Invoice Generated',
    shortLabel: 'Invoice',
    // Invoice Generated: invoice created after Accounts verification
    statuses: [
      LIFECYCLE.INVOICE,
      LIFECYCLE.DISPATCH,
      LIFECYCLE.DELIVERY,
      LIFECYCLE.DELIVERED,
      LIFECYCLE.CLOSED,
    ],
    // Date source: Invoices.Invoice Date (first/active invoice)
    dateSource: 'invoiceDate',
    order: 5,
  },
  {
    key: 'dispatch',
    label: 'Dispatched',
    shortLabel: 'Dispatched',
    // Dispatched: dispatch completed
    // Maps to: Dispatch, Delivery, Delivered, Closed
    statuses: [
      LIFECYCLE.DISPATCH,
      LIFECYCLE.DELIVERY,
      LIFECYCLE.DELIVERED,
      LIFECYCLE.CLOSED,
    ],
    // Date source: Dispatch.Dispatch Date (completed dispatch)
    dateSource: 'dispatchCompletedDate',
    order: 6,
  },
  {
    key: 'delivery',
    label: 'Delivered',
    shortLabel: 'Delivered',
    // Delivered: delivery completed
    // Maps to: Delivery, Delivered, Closed
    statuses: [
      LIFECYCLE.DELIVERY,
      LIFECYCLE.DELIVERED,
      LIFECYCLE.CLOSED,
    ],
    // Date source: Delivery.Delivery Date (completed delivery)
    dateSource: 'deliveryCompletedDate',
    order: 7,
  },
  {
    key: 'pod',
    label: 'POD Verified',
    shortLabel: 'POD Verified',
    // POD Verified: proof of delivery verified
    // Maps to: Delivered, Closed (when POD verified)
    statuses: [LIFECYCLE.DELIVERED, LIFECYCLE.CLOSED],
    // Date source: Delivery.Verification Date
    dateSource: 'podVerifiedDate',
    order: 8,
  },
];

/**
 * Tracker stage states
 */
export const STAGE_STATE = {
  COMPLETED: 'completed',
  CURRENT: 'current',
  UPCOMING: 'upcoming',
  CANCELLED: 'cancelled',
};

/**
 * Determines the state of a tracker stage for a given order.
 *
 * @param {Object} order - Order object with orderStatus, items, etc.
 * @param {Object} moduleData - Related module data (invoices, payments, dispatch, delivery, MR)
 * @param {Object} stage - Tracker stage definition from TRACKER_STAGES
 * @param {number} currentStageIndex - Index of the currently active stage
 * @param {number} stageIndex - Index of the stage being evaluated
 * @returns {Object} { state, date, isCancelled }
 */
export function getStageState(order, moduleData, stage, currentStageIndex, stageIndex) {
  const orderStatus = normalizeLifecycle(order?.orderStatus || '');
  const isCancelled = orderStatus === LIFECYCLE.CANCELLED;

  // If order is cancelled, all future stages are cancelled, past stages completed
  if (isCancelled) {
    if (stageIndex < currentStageIndex) {
      return { state: STAGE_STATE.COMPLETED, date: getStageDate(order, moduleData, stage), isCancelled: false };
    }
    if (stageIndex === currentStageIndex) {
      return { state: STAGE_STATE.CANCELLED, date: getStageDate(order, moduleData, stage), isCancelled: true };
    }
    return { state: STAGE_STATE.CANCELLED, date: null, isCancelled: true };
  }

  // For terminal statuses (Delivered, Closed), all stages up to that point are completed
  if (isTerminal(orderStatus)) {
    if (stageIndex <= currentStageIndex) {
      return { state: STAGE_STATE.COMPLETED, date: getStageDate(order, moduleData, stage), isCancelled: false };
    }
    return { state: STAGE_STATE.UPCOMING, date: null, isCancelled: false };
  }

  // Normal active order
  if (stageIndex < currentStageIndex) {
    return { state: STAGE_STATE.COMPLETED, date: getStageDate(order, moduleData, stage), isCancelled: false };
  }
  if (stageIndex === currentStageIndex) {
    return { state: STAGE_STATE.CURRENT, date: getStageDate(order, moduleData, stage), isCancelled: false };
  }
  return { state: STAGE_STATE.UPCOMING, date: null, isCancelled: false };
}

/**
 * Determines the current tracker stage index based on Order Status and module data.
 */
export function getCurrentStageIndex(order, moduleData, activeStages = TRACKER_STAGES) {
  const orderStatus = normalizeLifecycle(order?.orderStatus || '');

  // Cancelled is a special case - show cancellation at the stage where it happened
  if (orderStatus === LIFECYCLE.CANCELLED) {
    // Find the last completed stage before cancellation
    // For simplicity, show at the last meaningful stage
    return activeStages.findIndex((s) => s.key === 'materialReady'); // approximate
  }

  // Map Order Status to tracker stage
  if (orderStatus === LIFECYCLE.PROCESSING || orderStatus === LIFECYCLE.WON) {
    // Check if stock has been checked
    const stockChecked = moduleData?.items?.some(
      (item) => item.fulfillmentType && item.fulfillmentType.trim() !== ''
    );
    if (stockChecked) {
      const allFullStock = moduleData?.items?.every(
        (item) => item.fulfillmentType === 'Full Stock'
      );
      if (allFullStock) {
        return activeStages.findIndex((s) => s.key === 'materialReady');
      }
      return activeStages.findIndex((s) => s.key === 'stockCheck');
    }
    // No stock check yet — the order is placed and Stock Check is the active step
    return activeStages.findIndex((s) => s.key === 'stockCheck');
  }

  if (orderStatus === LIFECYCLE.MATERIAL_REQUIRED) {
    return activeStages.findIndex((s) => s.key === 'stockCheck');
  }

  if (orderStatus === LIFECYCLE.ORDER_TO_COMPANY) {
    const otcIndex = activeStages.findIndex((s) => s.key === 'orderToCompany');
    return otcIndex >= 0 ? otcIndex : activeStages.findIndex((s) => s.key === 'stockCheck');
  }

  if (orderStatus === LIFECYCLE.AVAILABLE || orderStatus === LIFECYCLE.MATERIAL_AVAILABLE) {
    return activeStages.findIndex((s) => s.key === 'materialReady');
  }

  if (orderStatus === LIFECYCLE.ACCOUNTS) return activeStages.findIndex(s=>s.key==='accounts');
  if (orderStatus === LIFECYCLE.INVOICE) {
    return activeStages.findIndex((s) => s.key === 'invoice');
  }

  if (orderStatus === LIFECYCLE.PAYMENT) {
    const paymentIdx = activeStages.findIndex((s) => s.key === 'payment');
    if (paymentIdx >= 0) return paymentIdx;
    const approvedIdx = activeStages.findIndex((s) => s.key === 'approved');
    return approvedIdx >= 0 ? approvedIdx : activeStages.findIndex((s) => s.key === 'invoice');
  }

  if (orderStatus === LIFECYCLE.DISPATCH) {
    return activeStages.findIndex((s) => s.key === 'dispatch');
  }

  if (orderStatus === LIFECYCLE.DELIVERY || orderStatus === LIFECYCLE.PARTIALLY_DELIVERED || orderStatus === 'Partially Delivered') {
    return activeStages.findIndex((s) => s.key === 'delivery');
  }

  if (orderStatus === LIFECYCLE.DELIVERED || orderStatus === LIFECYCLE.CLOSED) {
    // Check if POD verified
    const deliveryList = moduleData?.deliveries || moduleData?.delivery || [];
    const podVerified = deliveryList.some(
      (d) => ['completed', 'verified'].includes((d.deliveryStatus || '').toLowerCase()) && d.verificationDate
    );
    if (podVerified) {
      return activeStages.findIndex((s) => s.key === 'pod');
    }
    return activeStages.findIndex((s) => s.key === 'delivery');
  }

  // Default to first stage
  return 0;
}

/**
 * Gets the date for a specific tracker stage from available data sources.
 *
 * @param {Object} order - Order object
 * @param {Object} moduleData - Related module data
 * @param {Object} stage - Tracker stage definition
 * @returns {string|null} ISO date string or null if not available
 */
export function getStageDate(order, moduleData, stage) {
  const dateSource = stage.dateSource;

  switch (dateSource) {
    case 'orderCreated':
      return order?.createdDate || order?.orderDate || null;

    case 'stockChecked':
      // Real event timestamp from the Activity_Log: the first recorded
      // stock check for this order. Never derived from today or creation date.
      return earliestTimestamp(
        activityEntries(moduleData).filter(
          (e) => ['Stock Checked', 'Stock Re-checked'].includes(e.type)
        )
      );

    case 'materialReady': {
      if (order?.reconciledAt && [LIFECYCLE.AVAILABLE, LIFECYCLE.MATERIAL_AVAILABLE].includes(normalizeLifecycle(order?.orderStatus || ''))) {
        return order.reconciledAt;
      }
      // Real event timestamp from the Activity_Log: the first time the order
      // actually moved to Available / Material Available.
      const actStamp = earliestTimestamp(
        activityEntries(moduleData).filter(
          (e) => e.meta?.newStatus === LIFECYCLE.AVAILABLE || e.meta?.newStatus === LIFECYCLE.MATERIAL_AVAILABLE
        )
      );
      if (actStamp) return actStamp;
      if ([LIFECYCLE.AVAILABLE, LIFECYCLE.MATERIAL_AVAILABLE].includes(normalizeLifecycle(order?.orderStatus || ''))) {
        return order?.updatedDate || null;
      }
      return null;
    }

    case 'orderToCompanyDate':
      return (
        moduleData?.materialRequest?.arrangementOrderDate ||
        moduleData?.materialRequest?.requestDate ||
        order?.updatedDate ||
        null
      );

    case 'accounts': {
      const scope = parseScope(order);
      return order.accounts?.createdAt || scope?.requestedAt || null;
    }
    case 'approved': {
      const scope = parseScope(order);
      return (
        order.accounts?.approvedAt ||
        scope?.approvedAt ||
        earliestDate(
          (moduleData?.payments || [])
            .filter((p) => ['verified', 'cleared'].includes((p.paymentStatus || '').toLowerCase()))
            .map((p) => p.verificationDate || p.paymentDate)
        ) ||
        null
      );
    }
    case 'invoiceDate':
      // Earliest non-cancelled invoice date ("Invoice Generated" moment),
      // falling back to the active invoice reference from getOrderWithItems.
      return earliestDate(
        (moduleData?.invoices || [])
          .filter((inv) => (inv.invoiceStatus || '').toLowerCase() !== 'cancelled')
          .map((inv) => inv.invoiceDate)
      ) || moduleData?.invoice?.invoiceDate || null;

    case 'paymentVerifiedDate':
      return earliestDate(
        (moduleData?.payments || [])
          .filter((p) => ['verified', 'cleared'].includes((p.paymentStatus || '').toLowerCase()))
          .map((p) => p.verificationDate)
      );

    case 'dispatchCompletedDate':
      return earliestDate(
        (moduleData?.dispatches || moduleData?.dispatch || [])
          .filter((d) => (d.dispatchStatus || '').toLowerCase() === 'completed')
          .map((d) => d.dispatchDate)
      );

    case 'deliveryCompletedDate':
      return earliestDate(
        (moduleData?.deliveries || moduleData?.delivery || [])
          .filter((d) => ['completed', 'verified'].includes((d.deliveryStatus || '').toLowerCase()))
          .map((d) => d.deliveryDate)
      );

    case 'podVerifiedDate':
      return earliestDate(
        (moduleData?.deliveries || moduleData?.delivery || [])
          .filter((d) => d.verificationDate && ['completed', 'verified'].includes((d.deliveryStatus || '').toLowerCase()))
          .map((d) => d.verificationDate)
      );

    default:
      return null;
  }
}

/** Safely parses the Fulfillment Accounts Approval Scope JSON on an order. */
function parseScope(order) {
  if (!order?.accountsApprovalScope) return null;
  if (typeof order.accountsApprovalScope === 'object') return order.accountsApprovalScope;
  try {
    return JSON.parse(order.accountsApprovalScope);
  } catch {
    return null;
  }
}

/** Activity_Log entries attached to moduleData (empty list when unavailable). */
function activityEntries(moduleData) {
  return Array.isArray(moduleData?.activity) ? moduleData.activity : [];
}

/** Earliest (oldest) entry timestamp among Activity_Log entries. */
function earliestTimestamp(entries) {
  const stamps = entries
    .map((e) => e?.timestamp)
    .filter((t) => typeof t === 'string' && t.trim() !== '')
    // ISO timestamps sort chronologically as strings.
    .sort();
  return stamps[0] || null;
}

/** Earliest valid date string among candidates (blank/missing are ignored). */
function earliestDate(values) {
  const valid = values
    .filter((v) => typeof v === 'string' && v.trim() !== '')
    .sort();
  return valid[0] || null;
}

/**
 * Checks if an order has partial fulfillment (some items delivered, some pending).
 *
 * @param {Object} order - Order object
 * @param {Array} items - Order items with fulfillment quantities
 * @returns {boolean}
 */
export function hasPartialFulfillment(order, items) {
  if (!items || items.length === 0) return false;

  const totalRequired = items.reduce((sum, item) => sum + (item.requiredQty || item.orderedQty || 0), 0);
  const totalDelivered = items.reduce((sum, item) => sum + (item.deliveredQty || 0), 0);

  return totalDelivered > 0 && totalDelivered < totalRequired - 0.001;
}

/**
 * Gets the fulfillment progress for display.
 *
 * @param {Array} items - Order items
 * @returns {Object} { totalRequired, totalInvoiced, totalDispatched, totalDelivered, percentage }
 */
export function getFulfillmentProgress(items) {
  if (!items || items.length === 0) {
    return { totalRequired: 0, totalInvoiced: 0, totalDispatched: 0, totalDelivered: 0, percentage: 0 };
  }

  const totalRequired = items.reduce((sum, item) => sum + (item.requiredQty || item.orderedQty || 0), 0);
  const totalInvoiced = items.reduce((sum, item) => sum + (item.invoicedQty || 0), 0);
  const totalDispatched = items.reduce((sum, item) => sum + (item.dispatchedQty || 0), 0);
  const totalDelivered = items.reduce((sum, item) => sum + (item.deliveredQty || 0), 0);

  const percentage = totalRequired > 0 ? Math.round((totalDelivered / totalRequired) * 100) : 0;

  return { totalRequired, totalInvoiced, totalDispatched, totalDelivered, percentage };
}

/**
 * Builds the complete timeline data for an order.
 *
 * @param {Object} order - Order object from getOrderWithItems
 * @param {Array} items - Order items
 * @param {Object} moduleData - { invoice, invoices, payments, dispatches, deliveries, activity, ... }
 * @returns {Object} Timeline data for the tracker UI
 */
export function buildOrderTimeline(order, items, moduleData) {
  // Stage detection for pre-invoice statuses inspects item fulfillment — the
  // order items are merged into moduleData for the duration of the call.
  const stageData = { ...moduleData, items };
  const orderStatus = normalizeLifecycle(order?.orderStatus || '');
  const includeOrderToCompanyStage =
    orderStatus === LIFECYCLE.ORDER_TO_COMPANY ||
    Boolean(moduleData?.materialRequest?.arrangingFrom) ||
    Boolean(moduleData?.materialRequest?.arrangementOrderNumber) ||
    (Array.isArray(items) && items.some((i) => i.itemStatus === LIFECYCLE.ORDER_TO_COMPANY || i.orderToCompanyStatus === LIFECYCLE.ORDER_TO_COMPANY));

  let activeStages = includeOrderToCompanyStage
    ? TRACKER_STAGES
    : TRACKER_STAGES.filter((s) => s.key !== 'orderToCompany');

  const scope = parseScope(order);
  if (order.accounts || scope) {
    activeStages = activeStages.filter((s) => s.key !== 'payment');
    activeStages.splice(
      activeStages.findIndex((s) => s.key === 'invoice'),
      0,
      { key: 'accounts', label: 'Accounts', shortLabel: 'Accounts', dateSource: 'accounts', statuses: ['Accounts'] },
      { key: 'approved', label: 'Payment Verified / Approved', shortLabel: 'Approved', dateSource: 'approved', statuses: [] },
    );
  }
  if (order.accounts && !order.accounts.invoiceId) {
    activeStages = activeStages.map((s) => (s.key === 'invoice' ? { ...s, label: 'Awaiting invoice' } : s));
  }
  const currentStageIndex = getCurrentStageIndex(order, stageData, activeStages);
  const isCancelled = orderStatus === LIFECYCLE.CANCELLED;
  const hasPartial = hasPartialFulfillment(order, items);
  const fulfillment = getFulfillmentProgress(items);

  const stages = activeStages.map((stage, index) => {
    const { state, date, isCancelled: stageCancelled } = getStageState(
      order,
      stageData,
      stage,
      currentStageIndex,
      index
    );

    let detail = null;
    if (stage.key === 'materialReady' && (state === STAGE_STATE.COMPLETED || state === STAGE_STATE.CURRENT)) {
      if (order?.previousStatus && order?.reconciledBy) {
        detail = `${order.previousStatus} → ${orderStatus} · ${order.reconciledBy}`;
      } else if (order?.reconciledBy) {
        detail = `Source: ${order.reconciledBy}`;
      }
    }

    return {
      key: stage.key,
      label: stage.label,
      shortLabel: stage.shortLabel,
      state,
      date: date ? formatDateForDisplay(date) : null,
      isoDate: date,
      detail,
      isCancelled: stageCancelled,
      elapsedFromPrevious: null,
      order: stage.order,
    };
  });

  // Elapsed calendar days between consecutive steps — only between steps whose
  // event has actually happened (completed/current) and only when BOTH real
  // completion timestamps exist. Pending steps and missing/invalid or
  // out-of-order timestamps never produce a duration.
  for (let i = 1; i < stages.length; i++) {
    const prev = stages[i - 1];
    const cur = stages[i];
    const prevHappened = prev.state === STAGE_STATE.COMPLETED || prev.state === STAGE_STATE.CURRENT;
    const curHappened = cur.state === STAGE_STATE.COMPLETED || cur.state === STAGE_STATE.CURRENT;
    if (!prevHappened || !curHappened) continue;
    cur.elapsedFromPrevious = computeElapsed(prev.isoDate, cur.isoDate);
  }

  return {
    orderId: order?.orderId,
    orderStatus: normalizeLifecycle(order?.orderStatus || ''),
    currentStageKey: activeStages[currentStageIndex]?.key || 'placed',
    currentStageIndex,
    isCancelled,
    hasPartialFulfillment: hasPartial,
    fulfillment,
    stages,
  };
}

/** Month lookup for the sheet's d-MMM-yy display format. */
const TRACKER_MONTHS = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

/**
 * Parses a tracker date value into calendar date parts { year, month, day }.
 * Handles ISO dates (YYYY-MM-DD), ISO datetimes (the UTC calendar date part is
 * used as written — never re-projected through the local timezone) and the
 * sheet display format (D-MMM-YY / D-MMM-YYYY). Returns null when unparseable.
 */
export function parseCalendarDate(value) {
  if (typeof value !== 'string') return null;
  const str = value.trim();
  if (!str) return null;

  const iso = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]) - 1;
    const day = Number(iso[3]);
    if (year >= 1900 && year <= 2200 && month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
    return null;
  }

  const sheet = str.match(/^(\d{1,2})-([A-Za-z]{3,9})-(\d{2}|\d{4})$/);
  if (sheet) {
    const month = TRACKER_MONTHS[sheet[2].toLowerCase()];
    if (month === undefined) return null;
    const day = Number(sheet[1]);
    if (day < 1 || day > 31) return null;
    const year = sheet[3].length === 4 ? Number(sheet[3]) : 2000 + Number(sheet[3]);
    return { year, month, day };
  }

  return null;
}

/**
 * Elapsed calendar time between two completion timestamps.
 * Returns { days, label } or null when either date is missing/invalid or the
 * pair is out of order (never a misleading duration). Same calendar date →
 * { days: 0, label: 'Same day' }. Month/year boundaries are handled by doing
 * the arithmetic on UTC midnights of the calendar dates.
 */
export function computeElapsed(fromValue, toValue) {
  const from = parseCalendarDate(fromValue);
  const to = parseCalendarDate(toValue);
  if (!from || !to) return null;

  const ms = Date.UTC(to.year, to.month, to.day) - Date.UTC(from.year, from.month, from.day);
  if (!Number.isFinite(ms) || ms < 0) return null;

  const days = Math.round(ms / 86400000);
  return {
    days,
    label: days === 0 ? 'Same day' : days === 1 ? '1 day elapsed' : `${days} days elapsed`,
  };
}

/**
 * Formats a date string for display in the tracker.
 * Input can be ISO date or sheet format (d-MMM-yy).
 *
 * @param {string} dateStr - Date string
 * @returns {string} Formatted date (e.g., "05 Oct 2026")
 */
export function formatDateForDisplay(dateStr) {
  if (!dateStr) return null;

  // Try parsing ISO date first
  const isoMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    const date = new Date(Number(year), Number(month) - 1, Number(day));
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  // Try parsing sheet format (d-MMM-yy)
  const sheetMatch = dateStr.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2})$/);
  if (sheetMatch) {
    const [, day, month, year] = sheetMatch;
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthIndex = monthNames.findIndex((m) => m.toLowerCase() === month.toLowerCase());
    if (monthIndex >= 0) {
      const fullYear = 2000 + Number(year);
      const date = new Date(fullYear, monthIndex, Number(day));
      return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    }
  }

  // Fallback: return as-is
  return dateStr;
}