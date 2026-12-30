/**
 * One-time helper script to add the `Email Notification` column to the `Users`
 * Google Sheet (if missing) and set:
 *   - amol.dahake@deepsikha.in -> FALSE
 *   - all other users          -> TRUE
 *
 * Run locally (with .env.local configured):
 *   node scripts/set-user-email-notifications.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

// Load .env.local if present so Google Sheets credentials are available outside Next.js
const envPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

const DISABLE_EMAILS = new Set(['amol.dahake@deepsikha.in']);

const { getRows, ensureColumns, updateRow } = await import('../src/lib/googleSheets/googleSheetsService.js');
const { SHEET_NAMES } = await import('../src/lib/googleSheets/sheetConfig.js');
const { EMAIL_NOTIFICATION_COLUMN } = await import('../src/lib/users/usersService.js');

async function main() {
  console.log(`Ensuring "${EMAIL_NOTIFICATION_COLUMN}" column exists in "${SHEET_NAMES.USERS}"...`);
  await ensureColumns(SHEET_NAMES.USERS, [EMAIL_NOTIFICATION_COLUMN]);

  const rows = await getRows(SHEET_NAMES.USERS, { forceRefresh: true });
  let updated = 0;

  for (const row of rows) {
    const userId = String(row['User ID'] || '').trim();
    if (!userId) continue;
    const email = String(row['Email'] || '').trim().toLowerCase();
    const targetVal = DISABLE_EMAILS.has(email) ? 'FALSE' : 'TRUE';

    await updateRow(SHEET_NAMES.USERS, row.__rowIndex, { [EMAIL_NOTIFICATION_COLUMN]: targetVal }, {
      expectedIdColumn: 'User ID',
      expectedId: userId,
    });
    console.log(`  ${userId} (${email || 'no-email'}) -> ${targetVal}`);
    updated += 1;
  }

  console.log(`Done. Updated ${updated} user row(s).`);
}

main().catch((err) => {
  console.error('Failed to update Users sheet:', err.message);
  process.exit(1);
});
