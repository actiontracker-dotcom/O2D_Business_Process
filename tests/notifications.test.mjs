import test from 'node:test';
import assert from 'node:assert/strict';
import { generateEmailTemplate } from '../src/lib/notifications/notificationTemplates.js';
import { isValidEmail, normalizeEmail } from '../src/lib/notifications/notificationRecipients.js';

test('Email validation checks format correctly', () => {
  assert.equal(isValidEmail('user@example.com'), true);
  assert.equal(isValidEmail('sales.dept@company.co.in'), true);
  assert.equal(isValidEmail('invalid-email'), false);
  assert.equal(isValidEmail(''), false);
  assert.equal(isValidEmail(null), false);
});

test('Email normalization trims and lowercases', () => {
  assert.equal(normalizeEmail('  USER@Domain.COM  '), 'user@domain.com');
});

test('generateEmailTemplate generates correct subject and content for Order Created', () => {
  const result = generateEmailTemplate({
    eventType: 'ORDER_CREATED',
    orderId: 'ORD-20261001-0001',
    previousStatus: '',
    newStatus: 'Processing',
    orderData: {
      customerName: 'ACME Corp',
      totalOrderAmount: 15000,
      orderDate: '2026-10-01',
    },
    user: 'System Sync',
  });

  assert.match(result.subject, /New Order Created: ORD-20261001-0001/);
  assert.match(result.html, /ACME Corp/);
  assert.match(result.html, /ORD-20261001-0001/);
  assert.match(result.text, /ACME Corp/);
});

test('generateEmailTemplate generates correct subject and content for Invoice Stage', () => {
  const result = generateEmailTemplate({
    eventType: 'STATUS_CHANGED',
    orderId: 'ORD-20261001-0002',
    previousStatus: 'Processing',
    newStatus: 'Invoice',
    orderData: {
      customerName: 'Beta Industries',
      totalOrderAmount: 45000,
    },
    user: 'John Doe',
  });

  assert.match(result.subject, /Invoice Stage: Order ORD-20261001-0002/);
  assert.match(result.html, /Beta Industries/);
  assert.match(result.text, /Invoice/);
});

test('generateEmailTemplate generates correct subject and content for Material Required', () => {
  const result = generateEmailTemplate({
    eventType: 'STATUS_CHANGED',
    orderId: 'ORD-20261001-0003',
    previousStatus: 'Processing',
    newStatus: 'Material Required',
    orderData: {
      customerName: 'Gamma Logistics',
    },
    user: 'System Check',
  });

  assert.match(result.subject, /Material Required: Order ORD-20261001-0003/);
  assert.match(result.html, /Gamma Logistics/);
});

test('generateEmailTemplate generates correct subject for Delivery and Delivered stages', () => {
  const deliveryRes = generateEmailTemplate({
    eventType: 'STATUS_CHANGED',
    orderId: 'ORD-20261001-0004',
    previousStatus: 'Dispatch',
    newStatus: 'Delivery',
    orderData: { customerName: 'Delta Corp' },
  });
  assert.match(deliveryRes.subject, /Delivery In Progress: Order ORD-20261001-0004/);

  const deliveredRes = generateEmailTemplate({
    eventType: 'STATUS_CHANGED',
    orderId: 'ORD-20261001-0004',
    previousStatus: 'Delivery',
    newStatus: 'Delivered',
    orderData: { customerName: 'Delta Corp' },
  });
  assert.match(deliveredRes.subject, /Order Delivered: ORD-20261001-0004/);
});
