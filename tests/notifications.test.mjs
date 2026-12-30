import test from 'node:test';
import assert from 'node:assert/strict';
import { generateEmailTemplate } from '../src/lib/notifications/notificationTemplates.js';
import {
  isValidEmail,
  normalizeEmail,
  resolveDepartmentRecipients,
} from '../src/lib/notifications/notificationRecipients.js';
import { resolveStageRecipients } from '../src/lib/email/emailRecipients.js';
import { parseEmailNotificationValue, parseEmailNotification } from '../src/lib/users/usersService.js';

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

test('parseEmailNotificationValue and parseEmailNotification handle TRUE/FALSE, aliases and blank defaults', () => {
  assert.equal(parseEmailNotificationValue('TRUE'), true);
  assert.equal(parseEmailNotificationValue('true'), true);
  assert.equal(parseEmailNotificationValue(true), true);
  assert.equal(parseEmailNotificationValue('Yes'), true);
  assert.equal(parseEmailNotificationValue('1'), true);
  assert.equal(parseEmailNotificationValue(''), true);
  assert.equal(parseEmailNotificationValue(undefined), true);

  assert.equal(parseEmailNotificationValue('FALSE'), false);
  assert.equal(parseEmailNotificationValue('false'), false);
  assert.equal(parseEmailNotificationValue(false), false);
  assert.equal(parseEmailNotificationValue('No'), false);
  assert.equal(parseEmailNotificationValue('0'), false);
  assert.equal(parseEmailNotificationValue('off'), false);

  assert.equal(parseEmailNotification({ 'Email Notification': 'FALSE' }), false);
  assert.equal(parseEmailNotification({ 'email enabled': 'false' }), false);
  assert.equal(parseEmailNotification({ 'Email Notification': 'TRUE' }), true);
  assert.equal(parseEmailNotification({ 'Email': 'user@example.com' }), true);
});

test('resolveStageRecipients skips users with emailNotification=false (amol.dahake@deepsikha.in test case)', async () => {
  const sampleUsers = [
    { userId: 'U1', email: 'amol.dahake@deepsikha.in', status: 'Active', moduleAccess: 'all', emailNotification: false },
    { userId: 'U2', email: 'alok@deepsikha.in', status: 'Active', moduleAccess: 'all', emailNotification: true },
    { userId: 'U3', email: 'nutan@deepsikha.in', status: 'Active', moduleAccess: ['order', 'invoice'], emailNotification: true },
    { userId: 'U4', email: 'inactive@deepsikha.in', status: 'Inactive', moduleAccess: 'all', emailNotification: true },
  ];

  const recipients = await resolveStageRecipients({
    newStage: 'Invoice',
    event: 'INVOICE_CREATED',
    users: sampleUsers,
  });
  assert.deepEqual(recipients.sort(), ['alok@deepsikha.in', 'nutan@deepsikha.in']);

  // If ALL matching active users explicitly set emailNotification=false, do NOT fall back to dme@deepsikha.in
  const allOptedOut = await resolveStageRecipients({
    newStage: 'Invoice',
    event: 'INVOICE_CREATED',
    users: [
      { userId: 'U1', email: 'amol.dahake@deepsikha.in', status: 'Active', moduleAccess: 'all', emailNotification: false },
    ],
  });
  assert.deepEqual(allOptedOut, []);
});

test('resolveDepartmentRecipients skips opted-out users including assigned salesPersonEmail', async () => {
  const sampleUsers = [
    { userId: 'U1', email: 'amol.dahake@deepsikha.in', role: 'Admin', status: 'Active', department: 'Orders', moduleAccess: 'all', emailNotification: false },
    { userId: 'U2', email: 'alok@deepsikha.in', role: 'Order', status: 'Active', department: 'Orders', moduleAccess: ['order'], emailNotification: true },
  ];

  const recipients = await resolveDepartmentRecipients({
    department: 'Orders',
    orderData: { salesPersonEmail: 'amol.dahake@deepsikha.in' },
    users: sampleUsers,
  });
  assert.deepEqual(recipients, ['alok@deepsikha.in']);

  const allOff = await resolveDepartmentRecipients({
    department: 'Orders',
    users: [{ userId: 'U1', email: 'amol.dahake@deepsikha.in', role: 'Admin', status: 'Active', department: 'Orders', moduleAccess: 'all', emailNotification: false }],
  });
  assert.deepEqual(allOff, []);
});
