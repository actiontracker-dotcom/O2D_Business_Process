// Preview is read-only. --apply only adds missing tabs/headers, never backfills records.
import { readTransaction } from '../src/lib/fulfillment/service.js';
import { schemaPreview, fulfillmentColumns } from '../src/lib/fulfillment/schema.mjs';
import { ensureSheetExists, ensureColumns } from '../src/lib/googleSheets/googleSheetsService.js';
import { fulfillmentView } from '../src/lib/fulfillment/model.mjs';
try {
  const tx = await readTransaction();
  const schema = schemaPreview(tx.headers);
  const orders = tx.db.Orders.map(o => {
    const v = fulfillmentView(tx.db, o['Order ID']);
    return { orderId: o['Order ID'], issues: v.issues, warnings: v.warnings };
  });
  console.log(JSON.stringify({ schema, orders }, null, 2));
  if (process.argv.includes('--apply')) {
    if (schema.issues.some(i => i.duplicates?.length)) throw Error('Resolve duplicate headers before additive migration.');
    for (const issue of schema.issues) {
      if (issue.missingSheet) await ensureSheetExists(issue.sheet, fulfillmentColumns[issue.sheet]);
      else if (issue.missing.length) await ensureColumns(issue.sheet, issue.missing);
    }
    console.log('Additive schema migration finished. No historical records changed.');
  }
} catch (e) { console.error('Migration stopped:', e.message); process.exitCode = 1; }
