/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

// DEV-ONLY: this script writes a sample workbook to a local dev folder for
// offline reference. It NEVER writes to the Google Spreadsheet and therefore
// cannot overwrite real inventory data. Production inventory now comes from
// the "Inventory" tab of the connected Google Spreadsheet.
const OUT_PATH = path.resolve(__dirname, '../data/dev/inventory-sample.xlsx');

const HEADERS = [
  'Part No.', 'Description', 'Group', 'Sub Group',
  'A RAIPUR', 'B RAIGARH', 'C AMBIKAPUR', 'D SATNA',
  'Last Purchase Date', 'Applicable Date', 'Standard Rate',
  'Location A RAIPUR', 'Location B RAIGARH', 'Location C AMBIKAPUR', 'Location D SATNA',
  'Raipur Stock Value', 'Raigarh Stock Value', 'Ambikapur Stock Value', 'Satna Stock Value',
  'Stock Status', 'Low Stock', 'Out of Stock', 'In Stock',
  'Minimum Qty', 'Pending Order In HO', 'Need to Order', 'Status', 'HSN Code',
  'Total Qty', 'Total Price', 'Part No', 'Status', 'Status1',
];

const GROUPS = [
  { group: 'CT ACI', subGroups: ['CT-39173990', 'CT-39173290', 'CT-39172390'] },
  { group: 'BEARINGS', subGroups: ['BR-84821090', 'BR-84822090'] },
  { group: 'HYDRAULICS', subGroups: ['HY-84139190', 'HY-40091200'] },
  { group: 'ELECTRICALS', subGroups: ['EL-85369090', 'EL-85444990'] },
  { group: 'FASTENERS', subGroups: ['FA-73181500', 'FA-73182100'] },
  { group: 'FILTERS', subGroups: ['FI-84212300', 'FI-84213900'] },
];

const DESCRIPTIONS = [
  'PLASTIC TUBE', 'TUBE ID4 OD6 BLACK', 'BALL BEARING 6205', 'ROLLER BEARING 32210',
  'HYDRAULIC HOSE 1/2IN', 'O-RING SEAL KIT', 'CONTACTOR 32A 3P', 'RELAY 24V DC',
  'HEX BOLT M10X40', 'HEX NUT M10', 'OIL FILTER ELEMENT', 'AIR FILTER ELEMENT',
  'WASHER FLAT M10', 'SPRING PIN 6X30', 'GASKET SET', 'PRESSURE SWITCH',
  'PROXIMITY SENSOR', 'SOLENOID VALVE 24V', 'V-BELT A47', 'CHAIN LINK 08B',
];

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }

function randomDate(daysBack) {
  const d = new Date();
  d.setDate(d.getDate() - randInt(0, daysBack));
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()}-${months[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function buildRow(i) {
  const groupDef = pick(GROUPS);
  const group = groupDef.group;
  const subGroup = pick(groupDef.subGroups);
  const description = pick(DESCRIPTIONS);
  const partNoNum = (1000 + i).toString().padStart(4, '0');
  const partNo = `00${randInt(10, 99)} ${partNoNum.slice(0, 4)} ${String(randInt(0, 99)).padStart(2, '0')}`;
  const partNoCompact = partNo.replace(/\s+/g, '');

  const a = Math.random() < 0.15 ? 0 : randInt(0, 40);
  const b = Math.random() < 0.2 ? 0 : randInt(0, 30);
  const c = Math.random() < 0.25 ? 0 : randInt(0, 20);
  const d = Math.random() < 0.3 ? 0 : randInt(0, 15);
  const totalQty = a + b + c + d;

  const standardRate = randInt(20, 5000);
  const minimumQty = Math.random() < 0.1 ? '' : randInt(3, 25);

  let stockStatus;
  if (totalQty === 0) stockStatus = 'Out of Stock';
  else if (minimumQty !== '' && totalQty < minimumQty) stockStatus = 'Low Stock';
  else stockStatus = 'In Stock';

  const pendingHO = Math.random() < 0.25 ? randInt(1, 50) : '';
  const hsnCode = `${randInt(3000, 8999)}${randInt(1000, 9999)}`;

  return [
    partNo, description, group, subGroup,
    a, b, c, d,
    randomDate(240), randomDate(30) + '', standardRate,
    'A RAIPUR', 'B RAIGARH', 'C AMBIKAPUR', 'D SATNA',
    a * standardRate, b * standardRate, c * standardRate, d * standardRate,
    stockStatus, stockStatus === 'Low Stock' ? 1 : 0, stockStatus === 'Out of Stock' ? 1 : 0, stockStatus === 'In Stock' ? 1 : 0,
    minimumQty, pendingHO, stockStatus === 'Low Stock' || stockStatus === 'Out of Stock' ? 1 : 0,
    'Post', hsnCode,
    totalQty, totalQty * standardRate,
    partNoCompact, 'Post', 'Post',
  ];
}

function generate(count = 500) {
  const rows = [HEADERS];
  for (let i = 0; i < count; i += 1) {
    rows.push(buildRow(i));
  }
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Inventory');

  const dir = path.dirname(OUT_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  XLSX.writeFile(workbook, OUT_PATH);
  console.log('------------------------------------------------------------');
  console.log('DEV SAMPLE ONLY - the real inventory database is Google Sheets.');
  console.log('This script does NOT touch the Google Spreadsheet. It wrote a');
  console.log('reference workbook with 500 generated rows to:');
  console.log(`  ${OUT_PATH}`);
  console.log('------------------------------------------------------------');
}

generate(500);
