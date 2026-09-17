import { NextResponse } from 'next/server';
import { GoogleSheetsError } from '@/lib/googleSheets/googleSheetsClient';
import { getSessionFromCookies } from '@/lib/auth';

export function jsonError(message, status = 400, extra = {}) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export function handleApiError(err) {
  console.error(err);
  if (err instanceof GoogleSheetsError) {
    const statusByCode = {
      NOT_CONFIGURED: 500,
      AUTH_FAILED: 502,
      SHEET_NOT_FOUND: 404,
      EMPTY_SHEET: 422,
      READ_FAILED: 502,
      WRITE_FAILED: 502,
      ROW_NOT_FOUND: 404,
      ROW_MISMATCH: 409,
    };
    return jsonError(err.message, statusByCode[err.code] || 500, { code: err.code });
  }
  return jsonError(err.message || 'Unexpected server error', 500);
}

/**
 * Requires an authenticated session with one of the allowed roles.
 *
 * Usage in API routes:
 *   const session = requireAuth(['Admin']);
 *   const session = requireAuth(['Admin', 'Accounts']);
 *   const session = requireAuth(['Admin', 'Accounts', 'Logistics', 'Invoice', 'Order']);
 *
 * Returns the session object on success, or null on failure (caller should
 * return 401/403).
 */
export function requireAuth(allowedRoles = []) {
  const session = getSessionFromCookies();
  if (!session) return null; // 401 - not authenticated
  if (allowedRoles.length > 0 && !allowedRoles.includes(session.role)) return null; // 403 - not authorized
  return session;
}

/**
 * Convenience wrapper: requires Admin role only.
 * Kept for backward compatibility during migration.
 */
export function requireAdmin() {
  return requireAuth(['Admin']);
}

export function parseIntSafe(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}
