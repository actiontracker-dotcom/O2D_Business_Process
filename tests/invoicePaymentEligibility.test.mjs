import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LIFECYCLE,
  evaluateInvoicePaymentEligibility,
  isInvoiceEligibleForPayment,
} from '../src/lib/orders/orderLifecycle.js';

test('Draft invoice is rejected even when Order Status is Invoice (ORD-20261225-0003 / INV-20261225-0001)', () => {
  const draftInvoice = {
    invoiceId: 'INV-20261225-0001',
    invoiceNumber: 'INV-20261225-0001',
    orderId: 'ORD-20261225-0003',
    invoiceStatus: 'Draft',
    totalInvoiceAmount: 147.5,
  };

  const res = evaluateInvoicePaymentEligibility(draftInvoice, LIFECYCLE.INVOICE);
  assert.equal(res.eligible, false);
  assert.match(res.reason, /draft/i);
  assert.equal(isInvoiceEligibleForPayment(draftInvoice, LIFECYCLE.INVOICE), false);
  assert.equal(isInvoiceEligibleForPayment(draftInvoice), false);
});

test('Blank or missing Invoice Status defaults to Draft and is rejected', () => {
  assert.equal(isInvoiceEligibleForPayment({ invoiceStatus: '' }, LIFECYCLE.INVOICE), false);
  assert.equal(isInvoiceEligibleForPayment({}, LIFECYCLE.INVOICE), false);
  assert.equal(isInvoiceEligibleForPayment(null, LIFECYCLE.INVOICE), false);
});

test('Cancelled or non-finalized invoice statuses are rejected', () => {
  assert.equal(isInvoiceEligibleForPayment({ invoiceStatus: 'Cancelled' }, LIFECYCLE.INVOICE), false);
  assert.equal(isInvoiceEligibleForPayment({ invoiceStatus: 'Canceled' }, LIFECYCLE.INVOICE), false);
  assert.equal(isInvoiceEligibleForPayment({ invoiceStatus: 'Pending' }, LIFECYCLE.INVOICE), false);
  assert.equal(isInvoiceEligibleForPayment({ invoiceStatus: 'Rejected' }, LIFECYCLE.INVOICE), false);
});

test('Eligible finalized/approved/sent invoice becomes eligible when Order Status is Invoice', () => {
  for (const status of ['Sent', 'Finalized', 'Approved', 'Issued', 'Confirmed', 'Ready', 'Verified']) {
    const res = evaluateInvoicePaymentEligibility({ invoiceStatus: status }, LIFECYCLE.INVOICE);
    assert.equal(res.eligible, true, `Expected ${status} to be eligible`);
    assert.equal(res.reason, null);
  }
});

test('Send to Payment requires Order Status Invoice, while invoice-only payment recording allows already-Sent invoices', () => {
  const sentInvoice = { invoiceId: 'INV-1', invoiceStatus: 'Sent' };

  assert.equal(isInvoiceEligibleForPayment(sentInvoice, LIFECYCLE.INVOICE), true);
  assert.equal(isInvoiceEligibleForPayment(sentInvoice, LIFECYCLE.PAYMENT), false);
  assert.equal(isInvoiceEligibleForPayment(sentInvoice, LIFECYCLE.DISPATCH), false);
  assert.equal(isInvoiceEligibleForPayment(sentInvoice, LIFECYCLE.DELIVERED), false);
  assert.equal(isInvoiceEligibleForPayment(sentInvoice, LIFECYCLE.CANCELLED), false);

  // Invoice-only check (used by createPayment for partial/subsequent payments)
  assert.equal(isInvoiceEligibleForPayment(sentInvoice), true);
  assert.equal(isInvoiceEligibleForPayment({ invoiceStatus: 'Draft' }), false);
});
