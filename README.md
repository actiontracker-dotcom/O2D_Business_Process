# Inventory & Stock Management System

A production-ready inventory and stock management web application built with
**Next.js (App Router, JavaScript)**, using a **Google Spreadsheet as the
database**. The "Inventory" tab of the connected spreadsheet is the single
source of truth for inventory — no SQL database, MongoDB, or Firebase involved.

---

## 1. Getting Started

```bash
npm install
# 1. Create a Google service account with edit access to your spreadsheet.
# 2. Fill in GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY and GOOGLE_SHEET_ID
#    in .env.local (see section 2).
npm run dev
```

Visit `http://localhost:3000` — it redirects to `/dashboard`.

**Default admin login:** `admin` / `admin123` (change via `.env.local`, see below).
Everyone else has read-only access without logging in.

> `npm run seed` is **development-only**. It writes a generated sample workbook
> to `data/dev/inventory-sample.xlsx` for offline reference and never touches
> the Google Spreadsheet, so it can never overwrite real inventory data.

### Using your own spreadsheet

Share the spreadsheet with the service-account email (Editor permission is
required for writes). The app reads the "Inventory" tab directly. Column
matching is header-name based and tolerant of extra whitespace/casing, not
column position, so minor header variations are fine. Alternatively, log in as
admin and use **Admin → Import Data** to upload a file through the UI (with a
preview + confirmation step) — confirmed imports replace the "Inventory" tab.

---

## 2. Environment Variables (`.env.example`)

| Variable | Purpose |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Email of the Google service account with edit access to the spreadsheet |
| `GOOGLE_PRIVATE_KEY` | Multiline private key of the service account (escaped `\n` handled automatically) |
| `GOOGLE_SHEET_ID` | The ID from the spreadsheet URL (`.../spreadsheets/d/THIS_IS_IT/edit`) |
| `INVENTORY_SHEET_NAME` | Tab holding inventory rows (default `Inventory`) |
| `AUTH_SECRET` | Secret used to sign the admin session JWT — **change in production** |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Single admin account credentials |

Google credentials must stay server-side only — never expose them in
`NEXT_PUBLIC_*` variables and never commit `.env.local`.

---

## 3. Spreadsheet Schema

The parser (`src/lib/googleSheets/sheetHelpers.js` + `src/constants/inventory.js`)
maps the following headers (case/whitespace-insensitive) into internal
fields, and preserves any column it doesn't recognize under an `extra` bag so
**no data is ever silently dropped**:

```
Part No. · Description · Group · Sub Group
A RAIPUR · B RAIGARH · C AMBIKAPUR · D SATNA
Last Purchase Date · Applicable Date · Standard Rate
Location A/B/C/D RAIPUR/RAIGARH/AMBIKAPUR/SATNA
Raipur/Raigarh/Ambikapur/Satna Stock Value
Stock Status · Low Stock · Out of Stock · In Stock
Minimum Qty · Pending Order In HO · Need to Order
Status · HSN Code · Total Qty · Total Price
Part No · Status1
```

### Calculated, not trusted

Per the spec, values like Total Qty, per-location Stock Value, Total Price,
and Stock Status are **recomputed from raw per-location quantities and
Standard Rate** (`src/lib/calculations/inventoryCalculations.js`) rather than
blindly trusting whatever duplicated totals already exist in the sheet.

Stock Status logic:
- `Total Qty === 0` → **Out of Stock**
- `Minimum Qty` present and `Total Qty < Minimum Qty` → **Low Stock**
- `Minimum Qty` present and `Total Qty >= Minimum Qty` → **In Stock**
- `Minimum Qty` missing → we never invent a threshold; we fall back to the
  sheet's own Stock Status text if present, otherwise treat as In Stock
  (since it's not zero) — see comments in `inventoryCalculations.js`.

### Design decision: Minimum Qty is per-part, not per-location

The source schema has a single `Minimum Qty` column per part (not one per
location). The **Need to Order / Reorder Required** pages therefore compute
required quantity at the part level across all four locations combined, and
show "All Locations" in the Location column rather than fabricating
per-location minimums that don't exist in your sheet.

---

## 4. Architecture

```
src/
├── app/                  # Next.js App Router pages + API routes
│   ├── dashboard/
│   ├── inventory/        # All Stock, In/Low/Out of Stock, Need to Order, [partNo]
│   ├── locations/[locationCode]/
│   ├── purchase/         # Pending Orders, Reorder, History
│   ├── reports/          # Stock, Location, Value, Group, HSN, Aging
│   ├── masters/          # Groups, Sub Groups, Locations, HSN Codes
│   ├── admin/            # Import, Export, Settings, Activity Logs
│   ├── login/
│   └── api/               # Route Handlers (see below)
├── components/
│   ├── dashboard/  charts/  inventory/  tables/  layout/  ui/  reports/  masters/  admin/
├── lib/
│   ├── googleSheets/     # googleSheetsClient.js (auth) · googleSheetsService.js
│   │                     # (read/append/update/replace) · sheetConfig.js (tabs/columns)
│   │                     # · sheetHelpers.js (header mapping, parsing, dates)
│   ├── inventory/        # inventoryService.js (cache, query, updates), serializeRecord.js
│   ├── calculations/      # inventoryCalculations.js (derived fields, dashboard/location/group stats)
│   ├── ids.js             # stable unique ID generation (ORD-YYYYMMDD-####)
│   ├── auth.js  activityLog.js  apiHelpers.js  utils/
├── constants/inventory.js # Locations, header map, stock status enums
└── hooks/                 # useSession, useDebouncedValue, useInventoryQuery
```

Business logic never lives inside React components — every Google Sheets
read/write/calculation goes through `src/lib`.

### Page → API → Service → Sheets flow

```
UI  →  /api/* route handler  →  business service (inventoryService etc.)
    →  googleSheetsService  →  Google Sheets API  →  Google Spreadsheet
```

The spreadsheet is the database; the "Inventory" tab is the authoritative
source for current inventory.

### API Routes

```
GET/PUT /api/inventory                 search, filter, sort, paginate / edit a record
GET     /api/inventory/[partNo]
GET     /api/inventory/stats           dashboard KPIs + chart data
GET     /api/inventory/locations
GET     /api/inventory/groups
GET     /api/inventory/low-stock | out-of-stock | need-to-order | pending-orders
POST    /api/inventory/import          multipart upload, mode=preview|confirm
GET     /api/inventory/export          ?format=xlsx|csv
POST    /api/auth/login | logout       GET /api/auth/session
GET     /api/activity-logs
```

No route ever returns spreadsheet credentials or filesystem paths to the client.

### Performance

- Each worksheet is fetched once and cached in-process for 30 seconds
  (`CACHE_TTL_MS` in `googleSheetsService.js`), and the inventory service
  caches normalized records for another 30 seconds, so a burst of requests
  doesn't hammer the Sheets API repeatedly.
- Writes invalidate the relevant cache immediately, so updates become visible
  on the next fetch.
- Search is debounced client-side (350ms) before hitting the API.
- Filtering, sorting, and pagination all happen server-side — the client
  never receives more than one page of rows.

### Google Sheets write safety

- Reads and writes route exclusively through `src/lib/googleSheets/*`.
- Every write is serialized through an in-process write-lock queue
  (`googleSheetsService.js`) to avoid two concurrent requests racing.
- Row edits target the exact cells of the exact row (found by its stable
  identifier, re-verified before writing) — the rest of the row, every other
  row, and every unrecognized column is left untouched. No full-sheet rewrites
  for routine updates.
- The only full-tab rewrite is the admin-triggered Import Data flow
  (`replaceSheetGrid`), which requires a preview + explicit confirmation.

> **Note:** the write-lock is in-process only. If you run multiple server
> processes against the same spreadsheet, concurrent writes from different
> processes are not coordined — the Sheets API is atomic per cell-range
> request, but multi-instance write coordination (e.g. via a lock table or a
> proper transaction layer) is a deliberate, documented limitation.

---

## 5. Authentication

A minimal single-admin-account system (`src/lib/auth.js`): a signed,
httpOnly JWT cookie set on login. Everyone else browses read-only. Mutating
API routes (`PUT /api/inventory`, import, export) check `requireAdmin()`
server-side regardless of what the UI shows, and `src/middleware.js` also
redirects unauthenticated visitors away from `/admin/*` pages for a better
UX. Change `ADMIN_USERNAME` / `ADMIN_PASSWORD` / `AUTH_SECRET` before any
real deployment.

---

## 6. Activity Logs

Append-only rows in the **Activity_Log** tab of the spreadsheet
(`src/lib/activityLog.js`) recording: Excel Imported, Part Updated, Report
Exported, User Login. Visible to admins at **Admin → Activity Logs**. Log
writes are best-effort by design — a failure to record an audit row never
takes down the operation that produced it.

---

## 7. Deployment Notes (important)

This app reads and writes a Google Spreadsheet through the official Google
Sheets API using a **service account**. That means:

- The service account needs **Editor** access on the spreadsheet (share it
  with the service-account email).
- Credentials stay server-side (`.env.local` / environment variables) and are
  never exposed to the browser. Private-key `\n` escapes are handled
  automatically.
- Because the "database" lives in Google's cloud, the app works fine on
  serverless platforms (Vercel, etc.) — there is no local writable filesystem
  dependency anymore.

---

## 8. What's intentionally NOT faked

- **Purchase History** page explicitly states that the current sheet has no
  transaction-level purchase log (only a single "Last Purchase Date" per
  part) rather than inventing fake order history.
- Reorder quantities are only computed where `Minimum Qty` exists in the
  sheet; rows without it show "—" instead of a fabricated number.
- Dashboard numbers, charts, and every report are calculated live from the
  loaded spreadsheet — nothing is hardcoded.

---

## 9. Verifying it works

```bash
npm run build   # production build
npm run start   # or `npm run dev` for local development
```

Then check: dashboard loads with real numbers, search/filters/sort/pagination
work on `/inventory`, location pages (`/locations/A` etc.) show location-
scoped data, a part detail page renders, admin login unlocks Import/Export/
Settings/Activity Logs, editing a part via the pencil icon updates the
spreadsheet's "Inventory" tab (and becomes visible after refresh), and Import
shows a preview before confirming.

If the app is started without Google credentials, the API returns a clear
"Google Sheets is not configured" error and the UI shows an error state —
it never falls back to sample/fake inventory data.
