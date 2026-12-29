import { NextResponse } from 'next/server';
import XLSX from 'xlsx';
import { buildHeaderIndex, mapRowToRecord, parseText } from '@/lib/googleSheets/sheetHelpers';
import { replaceSheetGrid } from '@/lib/googleSheets/googleSheetsService';
import { INVENTORY_SHEET_NAME } from '@/lib/googleSheets/sheetConfig';
import { invalidateCache } from '@/lib/inventory/inventoryService';
import { recheckMaterialRequiredOrders } from '@/lib/orders/ordersService';
import { handleApiError, jsonError, requireModuleAccess } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activityLog';

/**
 * Parses an uploaded workbook buffer and returns a preview (rows found,
 * valid/invalid/duplicate counts, and row-level error messages) WITHOUT
 * writing anything. The client must call this endpoint with mode=preview
 * first, then re-submit with mode=confirm to actually replace the contents of
 * the Google Spreadsheet "Inventory" tab.
 */
function analyzeWorkbook(buffer) {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('The uploaded file has no worksheets.');
  }
  const worksheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, blankrows: false, raw: true, defval: '' });
  if (rows.length === 0) {
    throw new Error('The uploaded worksheet is empty.');
  }

  const [headerRow, ...dataRows] = rows;
  const headerIndex = buildHeaderIndex(headerRow);

  const errors = [];
  const seenPartNos = new Set();
  let validCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  dataRows.forEach((row, idx) => {
    const excelRowNumber = idx + 2; // +1 header, +1 for 1-based
    const record = mapRowToRecord(row, headerIndex);
    const partNo = parseText(record.partNo) || parseText(record.partNoAlt);
    const description = parseText(record.description);

    if (!partNo && !description) return; // fully blank row, ignore

    const rowErrors = [];
    if (!partNo) rowErrors.push('Missing Part No.');
    if (record.standardRate !== undefined && record.standardRate !== '' && Number.isNaN(Number(String(record.standardRate).replace(/[₹,\s]/g, '')))) {
      rowErrors.push('Invalid Standard Rate');
    }
    if (record.hsnCode && !/^\d{4,8}$/.test(parseText(record.hsnCode))) {
      rowErrors.push('Invalid HSN Code');
    }

    if (partNo && seenPartNos.has(partNo)) {
      duplicateCount += 1;
      errors.push({ row: excelRowNumber, message: `Duplicate Part No. "${partNo}"` });
    } else if (rowErrors.length > 0) {
      invalidCount += 1;
      rowErrors.forEach((msg) => errors.push({ row: excelRowNumber, message: msg }));
    } else {
      validCount += 1;
    }
    if (partNo) seenPartNos.add(partNo);
  });

  return {
    sheetName,
    totalRows: dataRows.filter((r) => r.some((c) => c !== '' && c !== undefined && c !== null)).length,
    validCount,
    duplicateCount,
    invalidCount,
    errors: errors.slice(0, 50), // cap preview errors shown to the client
    requiredColumnsPresent: REQUIRED_COLUMNS_PRESENT(headerIndex),
  };
}

function REQUIRED_COLUMNS_PRESENT(headerIndex) {
  return ['part no.', 'part no', 'parts no'].some((n) => headerIndex.some((h) => h.baseNormalized === n)) &&
    headerIndex.some((h) => h.baseNormalized === 'description');
}

export async function POST(request) {
  const session = requireModuleAccess('inventory');
  if (!session) return jsonError('Inventory module access required.', 403);

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const mode = formData.get('mode') || 'preview';

    if (!file || typeof file.arrayBuffer !== 'function') {
      return jsonError('No file was uploaded.', 400);
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    let analysis;
    let gridRows;
    try {
      const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) throw new Error('The uploaded file has no worksheets.');
      const worksheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, blankrows: false, raw: true, defval: '' });
      if (rows.length === 0) throw new Error('The uploaded worksheet is empty.');
      gridRows = rows; // [headerRow, ...dataRows]
      analysis = analyzeWorkbook(buffer);
    } catch (err) {
      return jsonError(`Invalid Excel file: ${err.message}`, 422);
    }

    if (mode === 'preview') {
      return NextResponse.json({ preview: analysis });
    }

    if (mode === 'confirm') {
      return jsonError('Inventory is read-only; Tally owns physical stock.', 405);
      const result = await replaceSheetGrid(INVENTORY_SHEET_NAME, gridRows);
      invalidateCache();
      logActivity({
        type: 'Excel Imported',
        user: session.sub,
        message: `Imported Excel file into ${INVENTORY_SHEET_NAME} tab (${analysis.validCount} valid rows, ${analysis.duplicateCount} duplicate, ${analysis.invalidCount} invalid)`,
        meta: analysis,
      });

      let autoRecheck = null;
      try {
        autoRecheck = await recheckMaterialRequiredOrders(session.sub || 'System Sync');
      } catch (err) {
        console.warn('[inventory/import] Auto stock recheck failed:', err.message);
      }

      return NextResponse.json({
        success: true,
        preview: analysis,
        path: `google-sheet:${INVENTORY_SHEET_NAME}`,
        autoRecheck,
      });
    }

    return jsonError('Invalid mode. Use "preview" or "confirm".', 400);
  } catch (err) {
    return handleApiError(err);
  }
}
