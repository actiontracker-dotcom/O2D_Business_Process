/**
 * Canonical Email Notification Event Definitions
 * Primary department-entry phases:
 *   1. ORDER_WON      -> Order module
 *   2. ACCOUNTS_READY -> Accounts module
 *   3. INVOICE_READY  -> Invoice module
 *   4. DISPATCH_READY -> Dispatch module
 *   5. DELIVERY_READY -> Delivery module
 */

export const EMAIL_EVENTS = {
  ORDER_WON: 'ORDER_WON',
  ACCOUNTS_READY: 'ACCOUNTS_READY',
  INVOICE_READY: 'INVOICE_READY',
  DISPATCH_READY: 'DISPATCH_READY',
  DELIVERY_READY: 'DELIVERY_READY',
  // Legacy constants retained for import compatibility (not auto-triggered in primary 5-phase flow)
  MATERIAL_REQUIRED: 'MATERIAL_REQUIRED',
  MATERIAL_AVAILABLE: 'MATERIAL_AVAILABLE',
  INVOICE_CREATED: 'INVOICE_CREATED',
  PAYMENT_CREATED: 'PAYMENT_CREATED',
  DISPATCH_CREATED: 'DISPATCH_CREATED',
  DELIVERY_CREATED: 'DELIVERY_CREATED',
  ORDER_DELIVERED: 'ORDER_DELIVERED',
};

export const PRIMARY_EMAIL_EVENTS = new Set([
  EMAIL_EVENTS.ORDER_WON,
  EMAIL_EVENTS.ACCOUNTS_READY,
  EMAIL_EVENTS.INVOICE_READY,
  EMAIL_EVENTS.DISPATCH_READY,
  EMAIL_EVENTS.DELIVERY_READY,
]);

export const EVENT_METADATA = {
  [EMAIL_EVENTS.ORDER_WON]: {
    title: 'New Order Received (Won)',
    phase: 'Order Won',
    department: 'Orders',
    module: 'order',
    actionLabel: 'Review & Send to Accounts',
    color: '#2563eb',
    description: 'A new won order has entered the Orders queue and is ready for review.',
  },
  [EMAIL_EVENTS.ACCOUNTS_READY]: {
    title: 'Action Required: Accounts Verification',
    phase: 'Accounts Ready',
    department: 'Accounts',
    module: 'accounts',
    actionLabel: 'Open Accounts Verification Form',
    color: '#0891b2',
    description: 'An order or fulfillment batch has been submitted to Accounts for verification.',
  },
  [EMAIL_EVENTS.INVOICE_READY]: {
    title: 'Action Required: Ready for Invoice',
    phase: 'Invoice Ready',
    department: 'Invoice',
    module: 'invoice',
    actionLabel: 'Open Invoice Form',
    color: '#7c3aed',
    description: 'Accounts approved this order or batch. It is now eligible for invoice generation.',
  },
  [EMAIL_EVENTS.DISPATCH_READY]: {
    title: 'Action Required: Ready for Dispatch',
    phase: 'Dispatch Ready',
    department: 'Dispatch',
    module: 'dispatch',
    actionLabel: 'Open Dispatch Form',
    color: '#4f46e5',
    description: 'An invoice has been generated and this batch is ready for dispatch.',
  },
  [EMAIL_EVENTS.DELIVERY_READY]: {
    title: 'Action Required: Awaiting Delivery & POD',
    phase: 'Delivery Ready',
    department: 'Delivery',
    module: 'delivery',
    actionLabel: 'Open Delivery & POD Form',
    color: '#0d9488',
    description: 'Dispatch details are completed. This batch is now ready for delivery confirmation and POD.',
  },
  [EMAIL_EVENTS.MATERIAL_REQUIRED]: {
    title: 'Material Request Created / Shortage Alert',
    module: 'materialRequest',
    color: '#8b5cf6',
    description: 'Out of stock items require procurement.',
  },
  [EMAIL_EVENTS.MATERIAL_AVAILABLE]: {
    title: 'Material Available / Order Processing',
    module: 'order',
    color: '#10b981',
    description: 'Required stock is now available for fulfillment.',
  },
  [EMAIL_EVENTS.INVOICE_CREATED]: {
    title: 'Invoice Generated',
    module: 'invoice',
    color: '#0284c7',
    description: 'An invoice has been generated for the order.',
  },
  [EMAIL_EVENTS.PAYMENT_CREATED]: {
    title: 'Payment Recorded / Verified',
    module: 'payment',
    color: '#06b6d4',
    description: 'Payment status updated for the order invoice.',
  },
  [EMAIL_EVENTS.DISPATCH_CREATED]: {
    title: 'Dispatch Created',
    module: 'dispatch',
    color: '#6366f1',
    description: 'Shipment is prepared for dispatch.',
  },
  [EMAIL_EVENTS.DELIVERY_CREATED]: {
    title: 'Delivery Initiated',
    module: 'delivery',
    color: '#14b8a6',
    description: 'Delivery record created for the order shipment.',
  },
  [EMAIL_EVENTS.ORDER_DELIVERED]: {
    title: 'Order Delivered Successfully',
    module: 'delivery',
    color: '#059669',
    description: 'Shipment has been delivered and verified.',
  },
};
