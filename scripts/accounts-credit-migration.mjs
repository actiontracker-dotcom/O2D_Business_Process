import { getSheetsClient, getConfiguredSheetId } from '../src/lib/googleSheets/googleSheetsClient.js';
import { ensureSheetExists, ensureColumns } from '../src/lib/googleSheets/googleSheetsService.js';
import { SHEET_NAMES, TAB_SCHEMAS } from '../src/lib/googleSheets/sheetConfig.js';

export async function dryRunMigration() {
  console.log('=== DRY RUN: Accounts & Credit Policy Migration Check ===');
  const client = await getSheetsClient();
  const spreadsheetId = getConfiguredSheetId();

  const res = await client.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties.title' });
  const titles = (res.data.sheets || []).map((s) => s.properties.title);

  const missingSheets = [];
  if (!titles.includes(SHEET_NAMES.CUSTOMER_CREDIT_POLICIES)) {
    missingSheets.push(SHEET_NAMES.CUSTOMER_CREDIT_POLICIES);
  }

  console.log('Existing sheets:', titles.length);
  console.log('Missing required sheets:', missingSheets.length ? missingSheets : 'None');

  const checkOrders = await client.spreadsheets.values.get({
    spreadsheetId,
    range: `${SHEET_NAMES.ORDERS}!1:1`,
  });
  const orderCols = checkOrders.data.values?.[0] || [];
  const missingOrderCols = ['Accounts Record'].filter((c) => !orderCols.includes(c));

  console.log('Missing Orders columns:', missingOrderCols.length ? missingOrderCols : 'None');

  return { missingSheets, missingOrderCols };
}

export async function runMigration() {
  console.log('=== RUNNING ACCOUNTS & CREDIT POLICY MIGRATION ===');
  await ensureSheetExists(
    SHEET_NAMES.CUSTOMER_CREDIT_POLICIES,
    TAB_SCHEMAS[SHEET_NAMES.CUSTOMER_CREDIT_POLICIES]
  );
  await ensureColumns(SHEET_NAMES.ORDERS, ['Accounts Record']);
  console.log('=== MIGRATION COMPLETE ===');
}

if (process.argv[1]?.includes('accounts-credit-migration.mjs')) {
  try {
    const { missingSheets, missingOrderCols } = await dryRunMigration();
    if (process.argv.includes('--apply')) {
      await runMigration();
    } else {
      console.log('Run with --apply to apply schema additions safely.');
    }
  } catch (err) {
    console.error('Migration check error:', err);
    process.exitCode = 1;
  }
}
