import fs from 'fs';
import path from 'path';
import { google } from 'googleapis';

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

const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
const privateKey = (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
const sheetId = process.env.GOOGLE_SHEET_ID;

const auth = new google.auth.GoogleAuth({
  credentials: { client_email: email, private_key: privateKey },
  scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const sheets = google.sheets({ version: 'v4', auth });

async function run() {
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: 'Order_Items!A1:ZZ1' });
  const headers = res.data.values?.[0] || [];
  console.log('Order_Items Headers Count:', headers.length);
  console.log('Order_Items Headers:', headers);

  const required = [
    'Available Qty', 'Reserved Qty', 'Short Qty', 'Fulfillment Type',
    'Item Status', 'Order to Company Status', 'Manual Reserved Qty'
  ];
  for (const req of required) {
    console.log(`Header "${req}": index = ${headers.indexOf(req)}`);
  }
}

run();
