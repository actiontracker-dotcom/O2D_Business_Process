/**
 * Signed, Expiring, User- & Batch-Bound Action Tokens for Email Workflow Links
 *
 * Security properties:
 *   - Signed with dedicated ACTION_TOKEN_SECRET (fallback AUTH_SECRET; fails closed in production).
 *   - Bound to exact { userId, email, phase, module, orderId, batchId, scopeId, invoiceId, dispatchId, deliveryId }.
 *   - Short expiration (default 72h, configurable via ACTION_TOKEN_TTL).
 *   - Unique `jti` enables replay/audit tracking in Activity_Log.
 *   - Opening a link with GET is strictly read-only; mutations require authenticated POST.
 */

import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';

const TOKEN_TYPE = 'o2d_email_action';
const DEFAULT_TTL = process.env.ACTION_TOKEN_TTL || '72h';

function getActionSecret() {
  const secret = process.env.ACTION_TOKEN_SECRET || process.env.AUTH_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('ACTION_TOKEN_SECRET or AUTH_SECRET must be configured in production.');
  }
  return 'dev-only-action-token-secret-change-in-prod';
}

export function createActionToken({
  userId,
  email,
  phase,
  module,
  orderId,
  batchId = '',
  scopeId = '',
  invoiceId = '',
  dispatchId = '',
  deliveryId = '',
  expectedStatus = '',
  expiresIn = DEFAULT_TTL,
}) {
  if (!userId || !email || !phase || !module || !orderId) {
    throw new Error('Missing required claims for email action token.');
  }
  const jti = `ACT-${randomUUID()}`;
  const payload = {
    typ: TOKEN_TYPE,
    jti,
    userId: String(userId).trim(),
    email: String(email).trim().toLowerCase(),
    phase: String(phase).trim(),
    module: String(module).trim(),
    orderId: String(orderId).trim(),
    batchId: String(batchId || '').trim(),
    scopeId: String(scopeId || '').trim(),
    invoiceId: String(invoiceId || '').trim(),
    dispatchId: String(dispatchId || '').trim(),
    deliveryId: String(deliveryId || '').trim(),
    expectedStatus: String(expectedStatus || '').trim(),
  };

  const token = jwt.sign(payload, getActionSecret(), { expiresIn });
  return { token, jti, payload };
}

export function verifyActionToken(token) {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Action token is missing.', expired: false, payload: null };
  }
  try {
    const decoded = jwt.verify(token, getActionSecret());
    if (!decoded || decoded.typ !== TOKEN_TYPE) {
      return { valid: false, error: 'Invalid action token type.', expired: false, payload: null };
    }
    if (!decoded.jti || !decoded.userId || !decoded.email || !decoded.phase || !decoded.module || !decoded.orderId) {
      return { valid: false, error: 'Action token is missing required claims.', expired: false, payload: null };
    }
    return { valid: true, error: '', expired: false, payload: decoded };
  } catch (err) {
    const expired = err?.name === 'TokenExpiredError';
    return {
      valid: false,
      expired,
      error: expired
        ? 'This action link has expired. Please open the order from the OTD portal.'
        : 'This action link is invalid or tampered.',
      payload: null,
    };
  }
}

export function buildActionUrl(token, appUrl = 'https://o2-d-business-process.vercel.app') {
  const safeBase = String(appUrl || '').replace(/\/$/, '');
  return `${safeBase}/action/${encodeURIComponent(token)}`;
}
