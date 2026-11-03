import { NextResponse } from 'next/server';
import { GoogleSheetsError } from '@/lib/googleSheets/googleSheetsClient';
import { getSessionFromCookies } from '@/lib/auth';
import { hasModuleAccess, hasUserManagementAccess, canAccessAPI, canWriteAPI } from '@/lib/permissions';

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
 * Legacy function - kept for backward compatibility.
 * New code should use requireModuleAccess or requireUserManagementAccess.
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

/**
 * Requires access to a specific business module.
 * @param {string} moduleKey - Module key (e.g., 'order', 'inventory', 'payment')
 * @returns {Object|null} Session object if authorized, null if not
 */
export function requireModuleAccess(moduleKey) {
  const session = getSessionFromCookies();
  if (!session) return null;
  if (!hasModuleAccess(session, moduleKey)) return null;
  return session;
}

/**
 * Requires User Management access.
 * @returns {Object|null} Session object if authorized, null if not
 */
export function requireUserManagementAccess() {
  const session = getSessionFromCookies();
  if (!session) return null;
  if (!hasUserManagementAccess(session)) return null;
  return session;
}

/**
 * Checks if the current session can access an API path (for middleware-style checks).
 * Read methods (GET/HEAD/OPTIONS) use canAccessAPI; write methods use canWriteAPI.
 */
export function checkAPIAccess(apiPath, method = 'GET') {
  const session = getSessionFromCookies();
  if (!session) return false;
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return canAccessAPI(session, apiPath);
  return canWriteAPI(session, apiPath, method);
}

export function parseIntSafe(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}