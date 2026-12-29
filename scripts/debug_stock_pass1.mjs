import fs from 'fs';
import path from 'path';

const envPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(envPath)) {
  const envText = fs.readFileSync(envPath, 'utf8');
  for (const line of envText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  }
}

async function run() {
  const { loadInventory } = await import('../src/lib/inventory/inventoryService.js');
  const { getRows } = await import('../src/lib/googleSheets/googleSheetsService.js');

  const invData = await loadInventory({ forceRefresh: true });
  console.log('--- Inventory Records ---');
  for (const r of invData.records) {
    if (r.partNo.includes('0070 6002')) {
      console.log(`Part: ${r.partNo}, totalQty: ${r.calc?.totalQty}`);
    }
  }

  const orderItems = await getRows('Order_Items');
  console.log('\n--- Order Items matching 0070 6002 10 ---');
  for (const item of orderItems) {
    if (String(item['Part No']).includes('0070 6002 10')) {
      console.log(item['Order ID'], item['Order Item ID'], item['Part No'], 'Ordered:', item['Ordered Qty'], 'Reserved:', item['Reserved Qty'], 'Dispatched:', item['Dispatched Qty']);
    }
  }
}

run();
