// Canonical location definitions used throughout the app.
// `stockColumn` / `valueColumn` / `locationColumn` refer to the *logical* field
// names produced by the sheet row mapper (see src/lib/googleSheets/sheetHelpers.js), not
// raw spreadsheet headers.
export const LOCATIONS = [
  {
    code: 'A',
    key: 'raipur',
    name: 'Raipur',
    label: 'A - Raipur',
    stockColumn: 'aRaipur',
    valueColumn: 'raipurStockValue',
  },
  {
    code: 'B',
    key: 'raigarh',
    name: 'Raigarh',
    label: 'B - Raigarh',
    stockColumn: 'bRaigarh',
    valueColumn: 'raigarhStockValue',
  },
  {
    code: 'C',
    key: 'ambikapur',
    name: 'Ambikapur',
    label: 'C - Ambikapur',
    stockColumn: 'cAmbikapur',
    valueColumn: 'ambikapurStockValue',
  },
  {
    code: 'D',
    key: 'satna',
    name: 'Satna',
    label: 'D - Satna',
    stockColumn: 'dSatna',
    valueColumn: 'satnaStockValue',
  },
];

export const STOCK_STATUS = {
  IN_STOCK: 'In Stock',
  LOW_STOCK: 'Low Stock',
  OUT_OF_STOCK: 'Out of Stock',
  UNKNOWN: 'Unknown',
};

export const STOCK_STATUS_BADGE_CLASS = {
  [STOCK_STATUS.IN_STOCK]: 'status-in-stock',
  [STOCK_STATUS.LOW_STOCK]: 'status-low-stock',
  [STOCK_STATUS.OUT_OF_STOCK]: 'status-out-of-stock',
  [STOCK_STATUS.UNKNOWN]: 'status-unknown',
};

// Maps the *known* raw sheet headers (as given in the source spreadsheet) to
// the internal field names the rest of the app works with. Matching is
// case-insensitive and whitespace-tolerant (see normalizeHeader in
// sheetHelpers.js), so small variations in the sheet still map correctly.
// Any column present in the sheet but not listed here is preserved as an
// "extra" column so we never silently drop data.
export const HEADER_MAP = {
  'part no.': 'partNo',
  'part no': 'partNoAlt',
  'parts no': 'partNo',
  description: 'description',
  group: 'group',
  'sub group': 'subGroup',
  'a raipur': 'aRaipur',
  'b raigarh': 'bRaigarh',
  'c ambikapur': 'cAmbikapur',
  'd satna': 'dSatna',
  'last purchase date': 'lastPurchaseDate',
  'applicable date': 'applicableDate',
  'standard rate': 'standardRate',
  'location a raipur': 'locationARaipur',
  'location b raigarh': 'locationBRaigarh',
  'location c ambikapur': 'locationCAmbikapur',
  'location d satna': 'locationDSatna',
  'raipur stock value': 'raipurStockValueRaw',
  'raigarh stock value': 'raigarhStockValueRaw',
  'ambikapur stock value': 'ambikapurStockValueRaw',
  'satna stock value': 'satnaStockValueRaw',
  'stock status': 'stockStatusRaw',
  'low stock': 'lowStockFlagRaw',
  'out of stock': 'outOfStockFlagRaw',
  'in stock': 'inStockFlagRaw',
  'minimum qty': 'minimumQty',
  'pending order in ho': 'pendingOrderInHO',
  'need to order': 'needToOrderRaw',
  status: 'status',
  'hsn code': 'hsnCode',
  'total qty': 'totalQtyRaw',
  'total price': 'totalPriceRaw',
  status1: 'status1',
};

export const REQUIRED_COLUMNS = ['partNo', 'description'];

export const DASHBOARD_ALERT_TYPES = [
  { key: 'outOfStock', label: 'Out of Stock Items', href: '/inventory/out-of-stock', color: 'rose' },
  { key: 'lowStock', label: 'Low Stock Items', href: '/inventory/low-stock', color: 'amber' },
  { key: 'needToOrder', label: 'Items Need to be Ordered', href: '/inventory/need-to-order', color: 'blue' },
  { key: 'pendingHO', label: 'Pending HO Orders', href: '/purchase/pending-orders', color: 'violet' },
];
