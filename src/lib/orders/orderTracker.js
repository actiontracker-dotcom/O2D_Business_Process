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
} from './orderLifecycle';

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
    key: 'confirmed',
    label: 'Order Confirmed',
    shortLabel: 'Confirmed',
    // Order Confirmed: no separate confirmation status exists in current system
    // Falls back to same statuses as 'placed' - completed when order exists
    statuses: [LIFECYCLE.PROCESSING, LIFECYCLE.WON],
    // No historical confirmation date available
    dateSource: 'orderConfirmed',
    order: 2,
  },
  {
    key: 'stockCheck',
    label: 'Stock Check',
    shortLabel: 'Stock Check',
    // Stock Check: when stock has been checked (Fulfillment Type populated)
    // Maps to: Processing, Material Required, Material Available
    statuses: [LIFECYCLE.PROCESSING, LIFECYCLE.MATERIAL_REQUIRED, LIFECYCLE.MATERIAL_AVAILABLE],
    // Date source: not historically tracked, derived from Fulfillment Type presence
    dateSource: 'stockChecked',
    order: 3,
  },
  {
    key: 'materialReady',
    label: 'Material Ready',
    shortLabel: 'Material Ready',
    // Material Ready: all items have full stock available
    // Maps to: Material Available (and Processing with full stock)
    statuses: [LIFECYCLE.MATERIAL_AVAILABLE],
    // Also completed if Processing + all items Full Stock
    altStatuses: [LIFECYCLE.PROCESSING],
    // Date source: not historically tracked
    dateSource: 'materialReady',
    order: 4,
  },
  {
    key: 'invoice',
    label: 'Invoice Generated',
    shortLabel: 'Invoice',
    // Invoice Generated: invoice created for the order
    // Maps to: Invoice, Payment, Dispatch, Delivery, Delivered, Closed
    statuses: [
      LIFECYCLE.INVOICE,
      LIFECYCLE.PAYMENT,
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
    key: 'payment',
    label: 'Payment Verified',
    shortLabel: 'Payment',
    // Payment Verified: payment verified/cleared
    // Maps to: Payment, Dispatch, Delivery, Delivered, Closed
    statuses: [
      LIFECYCLE.PAYMENT,
      LIFECYCLE.DISPATCH,
      LIFECYCLE.DELIVERY,
      LIFECYCLE.DELIVERED,
      LIFECYCLE.CLOSED,
    ],
    // Date source: Payments.Verification Date (verified/cleared payment)
    dateSource: 'paymentVerifiedDate',
    order: 6,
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
    order: 7,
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
    order: 8,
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
    order: 9,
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
export function getCurrentStageIndex(order, moduleData) {
  const orderStatus = normalizeLifecycle(order?.orderStatus || '');

  // Cancelled is a special case - show cancellation at the stage where it happened
  if (orderStatus === LIFECYCLE.CANCELLED) {
    // Find the last completed stage before cancellation
    // For simplicity, show at the last meaningful stage
    return TRACKER_STAGES.findIndex((s) => s.key === 'materialReady'); // approximate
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
        return TRACKER_STAGES.findIndex((s) => s.key === 'materialReady');
      }
      return TRACKER_STAGES.findIndex((s) => s.key === 'stockCheck');
    }
    return TRACKER_STAGES.findIndex((s) => s.key === 'confirmed');
  }

  if (orderStatus === LIFECYCLE.MATERIAL_REQUIRED) {
    return TRACKER_STAGES.findIndex((s) => s.key === 'stockCheck');
  }

  if (orderStatus === LIFECYCLE.MATERIAL_AVAILABLE) {
    return TRACKER_STAGES.findIndex((s) => s.key === 'materialReady');
  }

  if (orderStatus === LIFECYCLE.INVOICE) {
    return TRACKER_STAGES.findIndex((s) => s.key === 'invoice');
  }

  if (orderStatus === LIFECYCLE.PAYMENT) {
    return TRACKER_STAGES.findIndex((s) => s.key === 'payment');
  }

  if (orderStatus === LIFECYCLE.DISPATCH) {
    return TRACKER_STAGES.findIndex((s) => s.key === 'dispatch');
  }

  if (orderStatus === LIFECYCLE.DELIVERY) {
    return TRACKER_STAGES.findIndex((s) => s.key === 'delivery');
  }

  if (orderStatus === LIFECYCLE.DELIVERED || orderStatus === LIFECYCLE.CLOSED) {
    // Check if POD verified
    const podVerified = moduleData?.delivery?.some(
      (d) => ['completed', 'verified'].includes((d.deliveryStatus || '').toLowerCase()) && d.verificationDate
    );
    if (podVerified) {
      return TRACKER_STAGES.findIndex((s) => s.key === 'pod');
    }
    return TRACKER_STAGES.findIndex((s) => s.key === 'delivery');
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

    case 'orderConfirmed':
      // No separate confirmation date tracked historically
      return null;

    case 'stockChecked':
      // No historical stock check date tracked
      // Could derive from first Activity_Log 'Stock Checked' entry
      return null;

    case 'materialReady':
      // No historical material ready date tracked
      return null;

    case 'invoiceDate':
      return moduleData?.invoice?.invoiceDate || null;

    case 'paymentVerifiedDate':
      return moduleData?.payments?.find(
        (p) => ['verified', 'cleared'].includes((p.paymentStatus || '').toLowerCase())
      )?.verificationDate || null;

    case 'dispatchCompletedDate':
      return moduleData?.dispatch?.find(
        (d) => (d.dispatchStatus || '').toLowerCase() === 'completed'
      )?.dispatchDate || null;

    case 'deliveryCompletedDate':
      return moduleData?.delivery?.find(
        (d) => ['completed', 'verified'].includes((d.deliveryStatus || '').toLowerCase())
      )?.deliveryDate || null;

    case 'podVerifiedDate':
      return moduleData?.delivery?.find(
        (d) => d.verificationDate && ['completed', 'verified'].includes((d.deliveryStatus || '').toLowerCase())
      )?.verificationDate || null;

    default:
      return null;
  }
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
 * @param {Object} moduleData - { invoice, payments, dispatch, delivery, materialRequest }
 * @returns {Object} Timeline data for the tracker UI
 */
export function buildOrderTimeline(order, items, moduleData) {
  const currentStageIndex = getCurrentStageIndex(order, moduleData);
  const isCancelled = normalizeLifecycle(order?.orderStatus || '') === LIFECYCLE.CANCELLED;
  const hasPartial = hasPartialFulfillment(order, items);
  const fulfillment = getFulfillmentProgress(items);

  const stages = TRACKER_STAGES.map((stage, index) => {
    const { state, date, isCancelled: stageCancelled } = getStageState(
      order,
      moduleData,
      stage,
      currentStageIndex,
      index
    );

    return {
      key: stage.key,
      label: stage.label,
      shortLabel: stage.shortLabel,
      state,
      date: date ? formatDateForDisplay(date) : null,
      isoDate: date,
      isCancelled: stageCancelled,
      order: stage.order,
    };
  });

  return {
    orderId: order?.orderId,
    orderStatus: normalizeLifecycle(order?.orderStatus || ''),
    currentStageKey: TRACKER_STAGES[currentStageIndex]?.key || 'placed',
    currentStageIndex,
    isCancelled,
    hasPartialFulfillment: hasPartial,
    fulfillment,
    stages,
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