export const dynamic = 'force-dynamic';

import XLSX from 'xlsx';
import { queryInventory } from '@/lib/inventory/inventoryService';
import { handleApiError, requireAuth, jsonError } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activityLog';
import { LOCATIONS } from '@/constants/inventory';

function recordsToRows(records) {
  return records.map((r) => {
    const row = {
      'Part No.': r.partNo,
      Description: r.description,
      Group: r.group,
      'Sub Group': r.subGroup,
    };
    LOCATIONS.forEach((loc) => {
      row[loc.label] = r.calc.locationQuantities[loc.key];
    });
    row['Total Qty'] = r.calc.totalQty;
    row['Standard Rate'] = r.calc.standardRate;
    row['Total Stock Value'] = r.calc.totalPrice;
    row['Stock Status'] = r.calc.stockStatus;
    row['Minimum Qty'] = r.calc.hasMinimumQty ? r.calc.minimumQty : '';
    row['Pending HO'] = r.calc.pendingOrderInHO ?? '';
    row['HSN Code'] = r.hsnCode;
    row['Last Purchase Date'] = r.lastPurchaseDate || '';
    row['Applicable Date'] = r.applicableDate || '';
    return row;
  });
}

export async function GET(request) {
  const session = requireAuth(['Admin']);
  if (!session) return jsonError('Authentication required.', 401);

  try {
    const { searchParams } = new URL(request.url);
    const format = searchParams.get('format') === 'csv' ? 'csv' : 'xlsx';
    const search = searchParams.get('search') || '';

    const { records } = await queryInventory({ search, filters: {}, page: 1, pageSize: 100000 });
    const rows = recordsToRows(records);

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Export');

    logActivity({ type: 'Report Exported', user: session.sub, message: `Exported inventory (${format.toUpperCase()}, ${rows.length} rows)` });

    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(worksheet);
      return new Response(csv, {
        headers: {
          'Content-Type': 'text/csv',
          'Content-Disposition': 'attachment; filename="inventory-export.csv"',
        },
      });
    }

    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    return new Response(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="inventory-export.xlsx"',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
