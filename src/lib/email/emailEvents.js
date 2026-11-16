/**
 * Canonical Email Notification Event Definitions
 */

export const EMAIL_EVENTS = {
  ORDER_WON: 'ORDER_WON',
  MATERIAL_REQUIRED: 'MATERIAL_REQUIRED',
  MATERIAL_AVAILABLE: 'MATERIAL_AVAILABLE',
  INVOICE_CREATED: 'INVOICE_CREATED',
  PAYMENT_CREATED: 'PAYMENT_CREATED',
  DISPATCH_CREATED: 'DISPATCH_CREATED',
  DELIVERY_CREATED: 'DELIVERY_CREATED',
  ORDER_DELIVERED: 'ORDER_DELIVERED',
};

export const EVENT_METADATA = {
  [EMAIL_EVENTS.ORDER_WON]: {
    title: 'New Won Order Created',
    module: 'order',
    color: '#3b82f6',
    description: 'A new order has been created from a Won quotation.',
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
