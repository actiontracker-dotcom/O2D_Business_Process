import { getSheetsClient, getConfiguredSheetId, GoogleSheetsError } from './googleSheetsClient.js';
import { buildHeaderIndex, normalizeHeader, rowsToObjects, columnIndexToLetter } from './sheetHelpers.js';

// Short 5-second safety TTL to prevent Google Sheets 429 API Quota Exceeded errors.
// Every write path (mutations) immediately calls invalidateAllSheetsCache() to clear
// the cache instantly.
const CACHE_TTL_MS = 5 * 1000;
const gridCache = globalThis.o2dGridCache ??= new Map(); // sheetName -> { rows, loadedAt }
const inflightReads = globalThis.o2dInflightReads ??= new Map(); // sheetName -> Promise<rows>

// Small in-process mutex so concurrent writes to the same spreadsheet are
// serialized instead of racing (matches the previous Excel write behavior).
let writeQueue = Promise.resolve();
function withWriteLock(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.catch(() => {});
  return run;
}

function isCacheFresh(entry) {
  return entry && Date.now() - entry.loadedAt < CACHE_TTL_MS;
}

function a1(sheetName, range) {
  return `'${sheetName}'!${range}`;
}
function assertWritableSheet(sheetName) {
  if (String(sheetName).toLowerCase() === 'inventory' || String(sheetName).toLowerCase() === String(process.env.INVENTORY_SHEET_NAME || 'Inventory').toLowerCase()) {
    throw new GoogleSheetsError('Inventory is read-only; Tally owns physical stock.', 'READ_ONLY_SHEET');
  }
}

async function getGridRows(sheetName, { forceRefresh = false } = {}) {
  const cached = gridCache.get(sheetName);
  if (!forceRefresh && isCacheFresh(cached)) {
    return cached.rows;
  }

  // Return in-flight promise if an identical API request is currently pending
  if (!forceRefresh && inflightReads.has(sheetName)) {
    return inflightReads.get(sheetName);
  }

  const promise = (async () => {
    let lastError = null;
    const maxRetries = 2;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        if (attempt > 0) {
          await new Promise((resolve) => setTimeout(resolve, 1200 * attempt));
        }
        const client = await getSheetsClient();
        const spreadsheetId = getConfiguredSheetId();
        const res = await client.spreadsheets.values.get({
          spreadsheetId,
          range: sheetName,
          majorDimension: 'ROWS',
        });
        const rows = res.data.values || [];
        gridCache.set(sheetName, { rows, loadedAt: Date.now() });
        return rows;
      } catch (err) {
        lastError = err;
        const isQuota = err && (
          err.code === 429 ||
          err.status === 429 ||
          err.code === 403 ||
          String(err.message || '').includes('Quota exceeded') ||
          String(err.message || '').includes('Read requests')
        );

        if (isQuota && attempt < maxRetries) {
          continue;
        }

        if (!forceRefresh && isQuota && cached && cached.rows) {
          console.warn(`[GoogleSheets] API Quota limit hit for "${sheetName}", serving safety cache fallback.`);
          return cached.rows;
        }

        break;
      }
    }

    if (lastError && lastError.code === 404) {
      throw new GoogleSheetsError(`Worksheet "${sheetName}" was not found in the spreadsheet.`, 'SHEET_NOT_FOUND');
    }

    if (!forceRefresh && cached && cached.rows) {
      console.warn(`[GoogleSheets] API error for "${sheetName}", serving safety cache fallback:`, lastError?.message);
      return cached.rows;
    }

    throw new GoogleSheetsError(`Failed to read worksheet "${sheetName}": ${lastError?.message || 'Unknown error'}`, 'READ_FAILED');
  })();

  if (!forceRefresh) inflightReads.set(sheetName, promise);
  try {
    return await promise;
  } finally {
    if (!forceRefresh) inflightReads.delete(sheetName);
  }
}

export function invalidateSheetCache(sheetName) {
  if (sheetName) {
    gridCache.delete(sheetName);
  } else {
    gridCache.clear();
  }
}

export function invalidateAllSheetsCache() {
  gridCache.clear();
}

function hasAnyCellValue(row) {
  return Array.isArray(row) && row.some((c) => c !== undefined && c !== null && String(c).trim() !== '');
}

/**
 * Reads a worksheet as a raw grid (header row included). Never returns
 * fabricated/generated data: if the sheet is missing or the API fails, this
 * throws a controlled GoogleSheetsError instead.
 * Returns { sheetName, headerRow, headerIndex, dataRows }.
 */
export async function readSheet(sheetName, { forceRefresh = false } = {}) {
  const rows = await getGridRows(sheetName, { forceRefresh });

  if (rows.length === 0) {
    throw new GoogleSheetsError(`Worksheet "${sheetName}" is empty.`, 'EMPTY_SHEET');
  }

  const [headerRow, ...dataRowsUnfiltered] = rows;
  const headerIndex = buildHeaderIndex(headerRow);

  // Preserve genuine empty trailing rows is unnecessary; skip only rows that
  // are entirely blank so they never surface as broken "records".
  const dataRows = dataRowsUnfiltered.filter(hasAnyCellValue);

  return { sheetName, headerRow, headerIndex, dataRows };
}

/**
 * getSheetData — returns the raw grid (array-of-arrays, header row included).
 * @example getSheetData('Inventory') // => [['Part No.', ...], [row2...], ...]
 */
export async function getSheetData(sheetName) {
  return getGridRows(sheetName);
}

/**
 * getRows — reads a worksheet and returns data rows as objects keyed by the
 * original header text ("Part No", "Description", ...). Each row also carries
 * `__rowIndex` (0-based within the data rows) so callers can target updates
 * back to the exact same row. Duplicate headers keep the first non-empty value.
 */
export async function getRows(sheetName, options = {}) {
  const { headerRow, headerIndex, dataRows } = await readSheet(sheetName, options);
  return dataRows.map((rowArray, idx) => {
    const obj = { __rowIndex: idx };
    headerIndex.forEach(({ colIndex, original }) => {
      const cell = rowArray[colIndex];
      if (cell === undefined || cell === null || cell === '') return;
      if (obj[original] === undefined || String(obj[original]).trim() === '') {
        obj[original] = cell;
      }
    });
    return obj;
  });
}

/**
 * findRows — returns all data-row objects for which `predicate(row)` is true
 * (mirrors Array.filter semantics over the row objects).
 */
export async function findRows(sheetName, predicate, options = {}) {
  const rows = await getRows(sheetName, options);
  return rows.filter(predicate);
}

/**
 * findById — returns the first row whose `idColumn` header value === id.
 * Example: findById('Orders', 'Order ID', 'ORD-20260905-0001')
 */
export async function findById(sheetName, idColumn, id, options = {}) {
  const rows = await getRows(sheetName, options);
  const needle = String(id);
  return rows.find((r) => String(r[idColumn] ?? r[normalizeHeader(idColumn)] ?? '') === needle && needle !== '') || null;
}

/** Resolves original header text to a 0-based column index, or -1 when absent. */
export function findColumn(headerIndex, originalHeader) {
  const target = normalizeHeader(originalHeader);
  return headerIndex.find((h) => h.baseNormalized === target)?.colIndex ?? -1;
}

async function getLastDataRowNumber(sheetName, gridRows) {
  const usedRows = gridRows.filter(hasAnyCellValue).length;
  return Math.max(usedRows, 0);
}

/**
 * appendRow — appends one row to the worksheet. `row` is an object keyed by
 * the original header text; unknown keys are ignored, missing values are ''.
 */
export async function appendRow(sheetName, row) {
  return appendRows(sheetName, [row]);
}

/**
 * appendRows — appends several rows in a single batch. Never rewrites existing
 * rows; purely additive. Returns { appended, sheetName }.
 */
export async function appendRows(sheetName, rows) {
  assertWritableSheet(sheetName);
  if (!Array.isArray(rows) || rows.length === 0) return { appended: 0, sheetName };

  return withWriteLock(async () => {
    const client = await getSheetsClient();
    const spreadsheetId = getConfiguredSheetId();
    const fullGrid = await getGridRows(sheetName, { forceRefresh: true });

    const headerRow = fullGrid.length > 0 ? fullGrid[0] : [];
    const headerIndex = buildHeaderIndex(headerRow);

    const values = rows.map((row) =>
      headerRow.map((_, colIndex) => {
        const desc = headerIndex[colIndex];
        if (!desc) return '';
        const v = row[desc.original] !== undefined ? row[desc.original]
          : (desc.baseNormalized && row[desc.baseNormalized] !== undefined ? row[desc.baseNormalized] : row[desc.normalized]);
        return v === undefined || v === null ? '' : String(v);
      })
    );

    if (headerRow.length === 0) {
      throw new GoogleSheetsError(`Worksheet "${sheetName}" has no header row to align the appended data to.`, 'EMPTY_SHEET');
    }

    const appendRowNumber = (await getLastDataRowNumber(sheetName, fullGrid)) + 1;

    try {
      await client.spreadsheets.values.append({
        spreadsheetId,
        range: a1(sheetName, `A${appendRowNumber}`),
        valueInputOption: 'USER_ENTERED',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values },
      });
    } catch (err) {
      throw new GoogleSheetsError(`Failed to append rows to "${sheetName}": ${err.message}`, 'WRITE_FAILED');
    }

    invalidateSheetCache(sheetName);
    return { appended: values.length, sheetName };
  });
}

/**
 * updateRows — batched update of specific cells across several data rows of
 * ONE worksheet using a single values.batchUpdate API request. `updates` is an
 * array of { rowIndex, values, expectedId? }, where `rowIndex` is the 0-based
 * index within the data rows (header row is sheet row 1) and `values` is keyed
 * by original header text (unknown keys ignored, missing values untouched —
 * exactly like updateRow).
 *
 * Safety — same guarantees as updateRow, applied across the whole batch:
 *  - the worksheet is force-re-read ONCE inside the write lock, immediately
 *    before writing, so every row position and every expectedId is verified
 *    against the freshest grid available at write time;
 *  - when `expectedIdColumn` is provided, each update carries the stable
 *    record ID expected at that position; if ANY row moved or disappeared the
 *    entire batch is refused (ROW_MISMATCH) — a stale index can never silently
 *    clobber a different record;
 *  - duplicate rowIndex entries within one batch are rejected instead of
 *    silently overwriting each other;
 *  - all writes still serialize through the existing in-process write lock.
 *
 * IMPORTANT: one batched API request is NOT a database transaction. Google
 * Sheets gives no cross-request atomicity, and the in-process lock does not
 * coordinate multiple serverless instances — the documented multi-instance
 * limitation of this data layer still applies.
 *
 * Returns { updated: <cells written>, rowsUpdated: <rows touched>, sheetName }.
 */
export async function updateRows(sheetName, updates, { expectedIdColumn } = {}) {
  assertWritableSheet(sheetName);
  if (!Array.isArray(updates) || updates.length === 0) {
    return { updated: 0, rowsUpdated: 0, sheetName };
  }

  return withWriteLock(async () => {
    const client = await getSheetsClient();
    const spreadsheetId = getConfiguredSheetId();
    const { headerIndex, dataRows } = await readSheet(sheetName, { forceRefresh: true });

    const idCol = expectedIdColumn ? findColumn(headerIndex, expectedIdColumn) : -1;

    const seenRows = new Set();
    const ranges = [];
    let updatedCells = 0;

    for (const update of updates) {
      const { rowIndex, values, expectedId } = update;

      if (!dataRows[rowIndex]) {
        throw new GoogleSheetsError(`Row ${rowIndex + 2} does not exist in "${sheetName}".`, 'ROW_NOT_FOUND');
      }

      if (seenRows.has(rowIndex)) {
        throw new GoogleSheetsError(
          `Duplicate update for row ${rowIndex + 2} in a single batch on "${sheetName}".`,
          'DUPLICATE_ROW_UPDATE'
        );
      }
      seenRows.add(rowIndex);

      if (expectedIdColumn && expectedId !== undefined) {
        const current = idCol >= 0 ? String(dataRows[rowIndex][idCol] ?? '').trim() : '';
        if (current !== String(expectedId).trim()) {
          throw new GoogleSheetsError(
            `Record ${expectedId} moved or no longer exists. Refusing to overwrite a different row.`,
            'ROW_MISMATCH'
          );
        }
      }

      headerIndex.forEach(({ colIndex, original }) => {
        const v = values[original];
        if (v === undefined) return; // only update provided columns
        ranges.push({
          range: a1(sheetName, `${columnIndexToLetter(colIndex)}${rowIndex + 2}`),
          values: [[typeof v === 'string' ? v : String(v)]],
        });
        updatedCells += 1;
      });
    }

    if (ranges.length === 0) return { updated: 0, rowsUpdated: 0, sheetName };

    try {
      await client.spreadsheets.values.batchUpdate({
        spreadsheetId,
        requestBody: { valueInputOption: 'USER_ENTERED', data: ranges },
      });
    } catch (err) {
      throw new GoogleSheetsError(`Failed to update rows in "${sheetName}": ${err.message}`, 'WRITE_FAILED');
    }

    invalidateSheetCache(sheetName);
    return { updated: updatedCells, rowsUpdated: seenRows.size, sheetName };
  });
}

/**
 * updateRow — updates specific cells in one data row without touching any other
 * row/column. `rowIndex` is the 0-based index within the data rows (header is 0).
 * `values` is keyed by original header text. When `expectedIdColumn`/
 * `expectedId` are provided, the row is re-verified against the sheet before
 * writing so a stale index can never silently clobber a different record.
 *
 * Thin wrapper around updateRows with identical behavior, validation, error
 * codes and return shape.
 */
export async function updateRow(sheetName, rowIndex, values, { expectedIdColumn, expectedId } = {}) {
  const result = await updateRows(sheetName, [{ rowIndex, values, expectedId }], { expectedIdColumn });
  return { updated: result.updated, sheetName };
}

/**
 * replaceSheetGrid — clears a worksheet and writes a fresh grid
 * (array-of-arrays, header row included). Intended ONLY for the admin
 * "Import Data" bulk flow and never for routine per-row edits.
 */
export async function replaceSheetGrid(sheetName, gridRows) {
  assertWritableSheet(sheetName);
  return withWriteLock(async () => {
    const client = await getSheetsClient();
    const spreadsheetId = getConfiguredSheetId();

    try {
      await client.spreadsheets.values.clear({ spreadsheetId, range: sheetName });
      if (Array.isArray(gridRows) && gridRows.length > 0) {
        await client.spreadsheets.values.update({
          spreadsheetId,
          range: a1(sheetName, 'A1'),
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: gridRows },
        });
      }
    } catch (err) {
      throw new GoogleSheetsError(`Failed to replace the contents of "${sheetName}": ${err.message}`, 'WRITE_FAILED');
    }

    invalidateSheetCache(sheetName);
    return { sheetName, rowsWritten: Array.isArray(gridRows) ? gridRows.length : 0 };
  });
}

/**
 * ensureSheetExists — creates a worksheet with the given headers if it does
 * not already exist.  Safe to call repeatedly; no-ops when the sheet is present.
 */
export async function ensureSheetExists(sheetName, headers) {
  assertWritableSheet(sheetName);
  const client = await getSheetsClient();
  const spreadsheetId = getConfiguredSheetId();

  // Check if sheet already exists
  try {
    const res = await client.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties.title' });
    const titles = (res.data.sheets || []).map((s) => s.properties.title);
    if (titles.includes(sheetName)) return; // already exists
  } catch {
    // If we can't list sheets, let the create call fail naturally
  }

  // Create the sheet and write headers
  try {
    await client.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          { addSheet: { properties: { title: sheetName } } },
        ],
      },
    });

    if (Array.isArray(headers) && headers.length > 0) {
      await client.spreadsheets.values.update({
        spreadsheetId,
        range: `'${sheetName}'!A1`,
        valueInputOption: 'RAW',
        requestBody: { values: [headers] },
      });
    }

    invalidateSheetCache(sheetName);
  } catch (err) {
    // If the sheet was created by someone else between our check and write,
    // the addSheet request will fail with SHEET_ALREADY_EXISTS — safe to ignore.
    if (err?.message?.includes('already exists')) return;
    throw new GoogleSheetsError(`Failed to create worksheet "${sheetName}": ${err.message}`, 'WRITE_FAILED');
  }
}

/**
 * ensureColumns — appends any missing header columns to an EXISTING worksheet.
 * Purely additive: never reorders, renames, deletes, or rewrites existing
 * columns or data rows. Safe to call repeatedly (no-ops when all columns are
 * present). Returns { added, sheetName }.
 */
export async function ensureColumns(sheetName, columns) {
  assertWritableSheet(sheetName);
  if (!Array.isArray(columns) || columns.length === 0) return { added: 0, sheetName };

  return withWriteLock(async () => {
    const client = await getSheetsClient();
    const spreadsheetId = getConfiguredSheetId();
    const fullGrid = await getGridRows(sheetName, { forceRefresh: true });

    if (fullGrid.length === 0) {
      throw new GoogleSheetsError(`Worksheet "${sheetName}" has no header row.`, 'EMPTY_SHEET');
    }

    const headerRow = fullGrid[0];
    const headerIndex = buildHeaderIndex(headerRow);
    const present = new Set(headerIndex.map((h) => h.baseNormalized));

    const missing = columns.filter((c) => !present.has(normalizeHeader(c)));
    if (missing.length === 0) return { added: 0, sheetName };

    // Append after the last filled header cell — never inside existing columns.
    let lastFilled = headerRow.length - 1;
    while (lastFilled >= 0 && String(headerRow[lastFilled] ?? '').trim() === '') lastFilled -= 1;
    const startCol = lastFilled + 1;
    const endCol = startCol + missing.length - 1;

    try {
      await client.spreadsheets.values.update({
        spreadsheetId,
        range: a1(sheetName, `${columnIndexToLetter(startCol)}1:${columnIndexToLetter(endCol)}1`),
        valueInputOption: 'RAW',
        requestBody: { values: [missing] },
      });
    } catch (err) {
      if (err.message && err.message.includes('exceeds grid limits')) {
        try {
          const meta = await client.spreadsheets.get({ spreadsheetId });
          const sheetObj = meta.data.sheets.find((s) => s.properties.title.toLowerCase() === sheetName.toLowerCase());
          if (sheetObj) {
            await client.spreadsheets.batchUpdate({
              spreadsheetId,
              requestBody: {
                requests: [
                  {
                    appendDimension: {
                      sheetId: sheetObj.properties.sheetId,
                      dimension: 'COLUMNS',
                      length: missing.length + 5,
                    },
                  },
                ],
              },
            });
            await client.spreadsheets.values.update({
              spreadsheetId,
              range: a1(sheetName, `${columnIndexToLetter(startCol)}1:${columnIndexToLetter(endCol)}1`),
              valueInputOption: 'RAW',
              requestBody: { values: [missing] },
            });
          } else {
            throw err;
          }
        } catch (retryErr) {
          throw new GoogleSheetsError(`Failed to add columns to "${sheetName}": ${retryErr.message}`, 'WRITE_FAILED');
        }
      } else {
        throw new GoogleSheetsError(`Failed to add columns to "${sheetName}": ${err.message}`, 'WRITE_FAILED');
      }
    }

    invalidateSheetCache(sheetName);
    return { added: missing.length, sheetName };
  });
}

export { GoogleSheetsError };
export { rowsToObjects };
