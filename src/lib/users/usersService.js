import {
  getRows, findById, appendRow, updateRow, findRows,
} from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';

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
    __rowIndex: row.__rowIndex,
  };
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
  return inputPassword === storedPasswordHash;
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

export async function listUsers() {
  const rows = await getRows(SHEET);
  return rows
    .filter((r) => String(r['User ID'] || '').trim() !== '')
    .map(normalizeUser)
    .map(toSafeUser);
}

export async function findUserByUsername(username) {
  const rows = await findRows(SHEET, (r) => {
    const u = String(r['Username'] || '').trim().toLowerCase();
    return u === String(username).trim().toLowerCase();
  });
  if (rows.length === 0) return null;
  return normalizeUser(rows[0]);
}

export async function findUserById(userId) {
  const row = await findById(SHEET, 'User ID', userId);
  if (!row) return null;
  return normalizeUser(row);
}

export async function createUser({ username, password, fullName, email, role, status = 'Active', department = '' }) {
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
  };
  await appendRow(SHEET, row);
  return toSafeUser(normalizeUser({ ...row, __rowIndex: -1 }));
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

  if (Object.keys(sheetUpdates).length === 0) return toSafeUser(existing);

  await updateRow(SHEET, existing.__rowIndex, sheetUpdates, {
    expectedIdColumn: 'User ID',
    expectedId: userId,
  });

  return toSafeUser({ ...existing, ...updates, __rowIndex: existing.__rowIndex });
}
