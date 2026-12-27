import {
  getRows, findById, appendRow, updateRow, findRows,
} from '../googleSheets/googleSheetsService.js';
import { SHEET_NAMES } from '../googleSheets/sheetConfig.js';
import { generateId } from '../ids.js';

const SHEET = SHEET_NAMES.USERS;

function normalizeUser(row) {
  return {
    userId: row['User ID'] || '',
    username: row['Username'] || '',
    passwordHash: row['Password Hash'] || '',
    fullName: row['Full Name'] || '',
    email: row['Email'] || '',
    role: row['Role'] || '',
    status: row['Status'] || '',
    department: row['Department'] || '',
    // Module Access - single field for all permissions
    moduleAccess: parseModuleAccess(row['Module Access']),
    __rowIndex: row.__rowIndex,
  };
}

const VALID_MODULE_KEYS = ['accounts','receivables','order', 'inventory', 'invoice', 'payment', 'dispatch', 'delivery', 'otd'];

// Legacy role to module keys mapping (for backward compatibility with existing sheet data)
// Only used when the ENTIRE module access value is a single legacy role name
const LEGACY_ROLE_TO_MODULES = {
  'order': ['order', 'inventory', 'otd'],
  'accounts': ['accounts','receivables','order', 'invoice', 'payment', 'inventory', 'otd'],
  'logistics': ['order', 'dispatch', 'delivery', 'inventory', 'otd'],
  'invoice': ['order', 'invoice', 'payment', 'inventory', 'otd'],
};

function parseModuleAccess(value) {
  if (!value || String(value).trim() === '') return [];
  const v = String(value).trim();

  // Handle special values first (case-insensitive)
  const lower = v.toLowerCase();
  if (lower === 'all') return 'all';
  if (lower === 'all+user') return 'all+user';
  if (lower === 'user') return 'user';

  // Check if the ENTIRE value is a legacy role name (not a comma-separated list or JSON)
  // Only expand legacy roles for single values, not for lists
  if (LEGACY_ROLE_TO_MODULES[lower] && !v.includes(',')) {
    return LEGACY_ROLE_TO_MODULES[lower];
  }

  // Try JSON array
  try {
    const parsed = JSON.parse(v);
    if (Array.isArray(parsed)) {
      return normalizeModuleArray(parsed, false); // false = don't expand legacy roles for list items
    }
  } catch {}

  // Fallback: comma-separated string - treat each part as a module key, NOT a legacy role
  const parts = v.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return normalizeModuleArray(parts, false); // false = don't expand legacy roles for list items
}

function normalizeModuleArray(arr, expandLegacyRoles = true) {
  const seen = new Set();
  const result = [];
  for (const item of arr) {
    const lower = String(item).trim().toLowerCase();
    if (!lower) continue;
    // Handle legacy role names only if explicitly allowed (for single-value legacy role input)
    if (expandLegacyRoles && LEGACY_ROLE_TO_MODULES[lower]) {
      for (const mod of LEGACY_ROLE_TO_MODULES[lower]) {
        if (!seen.has(mod)) {
          seen.add(mod);
          result.push(mod);
        }
      }
    } else if (VALID_MODULE_KEYS.includes(lower)) {
      if (!seen.has(lower)) {
        seen.add(lower);
        result.push(lower);
      }
    }
    // Unknown/invalid module keys are silently ignored
  }
  return result;
}

function toSafeUser(user) {
  const { passwordHash, __rowIndex, ...safe } = user;
  return safe;
}

/**
 * Compare plaintext password against stored value.
 * STRUCTURED FOR FUTURE BCRYPT REPLACEMENT:
 *   To switch to bcrypt later, replace this function body with:
 *     import bcrypt from 'bcryptjs';
 *     return await bcrypt.compare(inputPassword, storedPasswordHash);
 */
export async function verifyPassword(inputPassword, storedPasswordHash) {
  return String(inputPassword || '').trim() === String(storedPasswordHash || '').trim();
}

/**
 * Hash password before storing.
 * STRUCTURED FOR FUTURE BCRYPT REPLACEMENT:
 *   To switch to bcrypt later, replace this function body with:
 *     import bcrypt from 'bcryptjs';
 *     return await bcrypt.hash(plainPassword, 12);
 */
export async function hashPassword(plainPassword) {
  return plainPassword;
}

const USER_CACHE_TTL_MS = 5 * 60 * 1000;
let usersCache = { data: null, loadedAt: 0 };

export function invalidateUsersCache() {
  usersCache = { data: null, loadedAt: 0 };
}

export async function listUsers({ forceRefresh = false } = {}) {
  if (!forceRefresh && usersCache.data && Date.now() - usersCache.loadedAt < USER_CACHE_TTL_MS) {
    return usersCache.data;
  }
  try {
    const rows = await getRows(SHEET);
    const users = rows
      .filter((r) => String(r['User ID'] || '').trim() !== '')
      .map(normalizeUser)
      .map(toSafeUser);
    usersCache = { data: users, loadedAt: Date.now() };
    return users;
  } catch (err) {
    if (usersCache.data) return usersCache.data;
    throw err;
  }
}

export async function findUserByUsername(username) {
  const rows = await findRows(SHEET, (r) => {
    const u = String(r['Username'] || '').trim().toLowerCase();
    return u === String(username).trim().toLowerCase();
  });
  if (rows.length === 0) return null;
  return normalizeUser(rows[0]);
}

export async function findUserByEmail(email) {
  if (!email) return null;
  const target = String(email).trim().toLowerCase();
  const rows = await findRows(SHEET, (r) => {
    const e = String(r['Email'] || '').trim().toLowerCase();
    return e === target;
  });
  if (rows.length === 0) return null;
  return normalizeUser(rows[0]);
}

export async function findUserByEmailOrUsername(identifier) {
  if (!identifier) return null;
  const target = String(identifier).trim().toLowerCase();
  const rows = await findRows(SHEET, (r) => {
    const email = String(r['Email'] || '').trim().toLowerCase();
    const username = String(r['Username'] || '').trim().toLowerCase();
    const fullName = String(r['Full Name'] || '').trim().toLowerCase();
    return email === target || username === target || fullName === target;
  });
  if (rows.length === 0) return null;
  return normalizeUser(rows[0]);
}

export async function findUserById(userId) {
  const row = await findById(SHEET, 'User ID', userId);
  if (!row) return null;
  return normalizeUser(row);
}

export async function createUser({ username, password, fullName, email, role, status = 'Active', department = '', moduleAccess = [] }) {
  const id = await generateId(SHEET);
  const passwordHash = await hashPassword(password);
  const row = {
    'User ID': id,
    'Username': username,
    'Password Hash': passwordHash,
    'Full Name': fullName,
    'Email': email,
    'Role': role,
    'Status': status,
    'Department': department,
    'Module Access': formatModuleAccessForSheet(moduleAccess),
  };
  await appendRow(SHEET, row);
  return toSafeUser(normalizeUser({ ...row, __rowIndex: -1 }));
}

function formatModuleAccessForSheet(moduleAccess) {
  if (!moduleAccess || (Array.isArray(moduleAccess) && moduleAccess.length === 0)) return '';
  if (moduleAccess === 'all' || moduleAccess === 'all+user' || moduleAccess === 'user') {
    return moduleAccess;
  }
  if (Array.isArray(moduleAccess)) {
    return JSON.stringify(moduleAccess);
  }
  return String(moduleAccess);
}

export async function updateUser(userId, updates) {
  const existing = await findUserById(userId);
  if (!existing) throw new Error('User not found');

  const sheetUpdates = {};
  if (updates.fullName !== undefined) sheetUpdates['Full Name'] = updates.fullName;
  if (updates.email !== undefined) sheetUpdates['Email'] = updates.email;
  if (updates.role !== undefined) sheetUpdates['Role'] = updates.role;
  if (updates.status !== undefined) sheetUpdates['Status'] = updates.status;
  if (updates.department !== undefined) sheetUpdates['Department'] = updates.department;
  if (updates.username !== undefined) sheetUpdates['Username'] = updates.username;
  if (updates.password !== undefined && updates.password !== '') {
    sheetUpdates['Password Hash'] = await hashPassword(updates.password);
  }
  // Module Access - single field
  if (updates.moduleAccess !== undefined) {
    sheetUpdates['Module Access'] = formatModuleAccessForSheet(updates.moduleAccess);
  }

  if (Object.keys(sheetUpdates).length === 0) return toSafeUser(existing);

  await updateRow(SHEET, existing.__rowIndex, sheetUpdates, {
    expectedIdColumn: 'User ID',
    expectedId: userId,
  });

  return toSafeUser({ ...existing, ...updates, __rowIndex: existing.__rowIndex });
}