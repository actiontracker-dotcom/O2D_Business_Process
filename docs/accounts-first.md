# Accounts-first rollout and verification

## What changed

The original Orders UI could post directly to the invoice service. That service built lines from the available subset, wrote the header and items separately and treated previous outstanding as a confirmation. Sending an invoice to Payment could create a pending payment. Verifying it could create Dispatch. The shared financial summary also counted pending transactions against the debt. Those dependencies made unpaid credit, prior receipts and post-delivery collection unsafe.

The new path is Won → Orders and Order_Items → FIFO → Available → Accounts → Invoice queue → generated invoice → pending Dispatch → Delivery → Delivered. Shortages stay in Material Required or Order to Company until reconciliation. The four intake filters remain. The register uses all orders. The master status is still Orders.Order Status. An approved order enters Invoice before the invoice exists. Invoice creation is an explicit second action. New invoices use the existing order line amounts, tax and discounts. One full invoice per new order is enforced. A partially invoiced historical order cannot be re-billed through this path.

### Data, migration and recovery

Read-only header checks covered Customers, Orders, Order_Items, Material_Requests, Inventory, Invoices, Invoice_Items, Payments, Dispatch, Delivery, Documents, Users and Activity_Log. The dry run identified one missing header, Orders.Accounts Record. No live writes, deployment or production migration were performed.

1. Pause business writers. Back up the entire workbook including formulas, permissions, named ranges and historical IDs. Use a separate copy and isolated credentials for acceptance testing. Disable email and any scheduled sync in that environment.
2. On Node 24 with the project dependencies installed, run `node --env-file=.env.local scripts/accounts-migration.mjs`. It checks header rows only. Resolve missing or duplicate required headers first.
3. On the authorized target only, run `node --env-file=.env.local scripts/accounts-migration.mjs --apply`. This uses ensureColumns for missing Accounts Record and any missing fulfillment or dispatch detail columns. Repeat the preview and expect an empty changes array. No rows are backfilled. The service requires the new header before accepting transactions.
4. Set the credit policy and warehouse, assign permissions, sign out and back in, and verify the scenarios below on the copy. Obtain business sign-off before rolling out.
5. For rollback, stop writes and take another backup. Before the first new transaction the old application can be restored with the additive columns left intact. After new transactions, isolate the affected orders and reconcile Orders, invoice lines, payments, stock and Activity_Log against the two snapshots before switching versions. The old code cannot safely process Accounts orders or distinguish new verified receipts. Do not roll back by deleting payments, clearing the new column, or overwriting later activity.

The JSON record is keyed by the existing Order ID. It stores status, type, due date, remarks, hold reason, actor, timestamps, approval snapshot and revision, approved amounts, prior exposure, limit, days, invoice and dispatch identifiers. Payments remains the ledger. AP- receipts have a blank Invoice ID until allocation. AI- invoices, AL- lines and AD- dispatches distinguish the protected flow. Legacy IDs and their payment links remain intact. No synthetic approvals are created. An issued new invoice and its items are immutable through the old edit routes. Legacy invoices retain Send to Payment and the old verification continuation.

Each new financial mutation reads a fresh batch, constructs header-mapped cell updates and appends, then sends one spreadsheets.batchUpdate including audit rows. Literal strings are written as strings. A shared in-process reservation mutex serializes plans. The batch rotates the named range O2D_Accounts_Revision on Orders A1. Concurrent writers using the same old range ID should conflict. This needs validation on real Sheets. Other tools, manual edits, stock jobs on separate hosts, legacy routes and later delivery writes do not participate in the revision protocol. Keep a single application writer and avoid sorting or editing sheets during transactions. On timeout reload first, check the order, transaction reference, invoice and audit trail, then retry the same request. Never change the reference to force a retry. For incomplete delivery compare dispatched and delivered quantities with dispatch and delivery IDs before resuming. Cache invalidation is local to the process.

### Permissions and business decisions

- User Management uses the existing Module Access field. An order grant can send a fully reserved order. The accounts grant groups view, entry, verification, approval, hold, resume, collection and reversal. Receivables is a separate read-only grant. Give collectors both grants. Invoice grants access to the approved queue, creation and handoff. Dispatch and Delivery retain their existing module guards. All-module admins retain access. Legacy single-value Accounts expands to include both new grants. Review existing explicit lists, especially payment-only staff. No credit override or separate maker/checker rule was introduced.
- O2D_CREDIT_POLICY is a server-only JSON object keyed by stable customer ID. Each authorized entry must supply eligible as true, limit as a numeric rupee amount and days as a positive integer. Optional byOrder maps exact order IDs with blank customer IDs to reviewed customer keys. Reconcile old IDs before enabling credit. There are no default limits or periods. Missing credit settings, unidentified customers, ambiguous matching unassigned historical orders, unpaid prior exposure with unknown maturity, overdue debt and excess exposure block normal approval. No prior records are displayed as unavailable. A configured eligible customer with no prior commitments may use the configured limit. Dates use India business days. Credit and partial approvals require remarks and a date from today through the configured term. Credit is checked again at invoice creation.
- Immediate requires the full verified amount. Credit requires zero upfront. Partial requires a positive verified amount below the total. All receipts require a unique reference per order, mode, date and positive amount to paise precision. Use a receipt number for cash. Pending entries reserve capacity against overpayment. A reversal retains the original payment and requires remarks. Receipt verification never advances fulfillment. Stock stays reserved on hold. Cancellation invokes FIFO reconciliation. Changed financial details invalidate invoice eligibility. Reopen verification before approving again.
- The existing dispatch code used A (Raipur) while the live header is A RAIPUR. New dispatch completion batches the actual deduction, lines, status and audit entry. O2D_DISPATCH_LOCATION defaults to A RAIPUR and accepts B RAIGARH, C AMBIKAPUR or D SATNA. Confirm the actual source before use. Multiple matching inventory rows or insufficient local stock stop completion. No automatic inter-warehouse transfer occurs. FIFO deducts only the remaining undispatched reservation. Legacy dispatch processing remains separate.
- The app has a Documents tab but no existing payment-proof upload control was identified. No payment-proof upload or new email notification template was added. Approval and invoice handoff use Activity_Log. Existing quotation and downstream notification paths remain. Test email was disabled.

## Routes and implementation map

| Area | Files and principal functions |
| --- | --- |
| New business logic | src/lib/accounts/rules.mjs (records, plan, reservation and credit checks), service.js (accountsView, transact, requestsFor, completeReservedDispatch) |
| New pages and API | src/app/accounts/page.js, src/app/receivables/page.js, src/components/accounts/Accounts.jsx, src/app/api/accounts/route.js. GET accepts optional id. POST accepts orderId and action send, save, record, verify, reverse, hold, resume, approve, invoice or dispatch. Invoice checks also apply to POST /api/invoices. |
| Intake and register | src/components/orders/OrdersPageClient.jsx, OrderDetailPageClient.jsx and StatusPageClient.jsx. src/app/api/orders/[orderId]/route.js. src/lib/orders/ordersService.js (getOrdersPage, serializeOrder, updateOrder, getOrderWithItems), orderLifecycle.js, orderTracker.js and reservationService.js (computeStockReconciliationPlan). src/lib/sync/quotationSyncService.js protects managed orders on resync. |
| Billing and fulfillment | src/app/api/invoices/route.js, src/lib/invoices/invoicesService.js (createInvoice and legacy guards), invoiceItemsService.js, src/components/invoices/InvoicesPageClient.jsx and InvoiceDetailPageClient.jsx, src/lib/payments/paymentsService.js and financialSummaryService.js, src/lib/dispatch/dispatchService.js, src/app/api/partial-deliver/route.js |
| Operations | src/lib/permissions.js, src/lib/users/usersService.js, src/components/layout/Sidebar.jsx, src/lib/otdDashboard/otdDashboardService.js and otdMetrics.mjs, src/components/otdDashboard/OTDDashboardClient.jsx, src/lib/googleSheets/sheetConfig.js and googleSheetsService.js, src/lib/utils/mutex.js |
| Tooling | New scripts/accounts-migration.mjs, .eslintrc.json, tests/accounts.test.mjs, tests/accounts-http.mjs, tests/fixture.cjs and tests/run-accounts.cjs. Updated package.json, package-lock.json, tests/otdMetrics.test.mjs and tests/reconciliation.test.mjs. No framework upgrade. |

## Manual acceptance on an isolated spreadsheet

1. Submit unique Won quotations for a stocked and a short part. Re-submit both. Verify one header per quotation, correct item rows and FIFO quantities. Arrange a partial purchase, confirm the shortage remains, then receive the balance and recheck. Send to Accounts twice. Check intake, register, timeline, audit and hold/resume.
2. Test three ₹50,000 orders. Verify ₹50,000 upfront, no upfront payment on authorized credit, and ₹25,000 upfront on partial terms. Try ₹20,000 as immediate, a negative entry, overpayment, unauthorized approval, expired terms and competing credit approvals. Verify a pending receipt reduces no balance. Change terms after approval and confirm the invoice is blocked.
3. Create invoices from the approved queue. Check allocation by Payment ID, compare tax and totals with the original order and PDF, send to Dispatch and compare the configured stock location before and after completion. Check partial and complete deliveries. Collect and reverse a balance after delivery and verify the order stays Delivered.
4. Compare Accounts, Receivables, the register and OTD using identical date cohorts and statuses. Check small laptop widths, role visibility, old invoices, payments and delivery history. Simulate a failed write and a lost response on the copy. Check unique IDs and audit entries after retry. Record real Sheets latency and quota use before sign-off.


## Executed checks

All financial writes used fixtures. The HTTP suite runs the compiled Next.js application and real API handlers on a temporary loopback port. The Google client is replaced with in-memory sheets before the app loads. The fixture is deliberately separate from normal application startup.

| Requested case | Outcome | Evidence and boundary |
| --- | --- | --- |
| 1 Won sync | Pass | Authenticated fixture sync, order detail and one reserved item |
| 2 Available stock | Pass | Full reservation handed off once, removed from active intake and visible in Accounts |
| 3 Short and arranged material | Pass | Short Won order blocked over HTTP. Reconciliation tests cover partial and full restocking, MR and Order to Company. Vendor entry UI not executed |
| 4 Immediate | Pass | ₹50,000 receipt through verification, invoice, dispatch and Delivered in browser and API |
| 5 Incomplete immediate | Pass | ₹20,000 unit test and ₹25,000 API rejection |
| 6 Credit | Pass | ₹50,000 unpaid after Delivered. Browser checked outstanding after Dispatch |
| 7 Limit | Pass | ₹49,999 cap rejected ₹50,000 including override attempt |
| 8 Partial | Pass | ₹25,000 verified and ₹25,000 balance through delivery. Also tested ₹12,345.67 |
| 9 Multiple payments | Pass | Two receipts allocated to one invoice, duplicate references suppressed |
| 10 Later collection | Pass | Delivered remained Delivered after closing balance and after simulated reversal |
| 11 Hold | Pass | Required reason, blocked invoice, reserved stock retained, reopen |
| 12 Bypass | Pass | Direct POST /api/invoices returned 400 before approval and 403 without Invoice permission |
| 13 Concurrency | Pass on fixtures | Two concurrent requests for send, record, verify, approve, invoice and dispatch. Multi-worker Google conflict behavior not executed |
| 14 Inventory | Pass on fixtures | Shared stock, hold, cancellation and previously dispatched quantity exercised in reconciliation tests |
| 15 Legacy | Pass on fixtures | Legacy payment verified and moved to Dispatch, old invoice retained, no approval fabricated. Live historical write testing not executed |
| 16 Roles | Pass on API | Order, Accounts, Invoice, Receivables and all-module sessions. Browser used all-module session. Restricted-role UI matrix not executed |
| 17 Dashboard | Pass on sampled cases | Browser showed 3 Accounts of 6 before handoff, 4 pending after. HTTP checked active list, register and dashboard. Full filter permutation and export parity not executed |
| 18 Stale approval | Pass | Changed payment terms blocked invoice until review |
| 19 Partial delivery | Pass | Existing split fixture completed one of two units, remained Partially Delivered with ₹600 pending |
| 20 Failure recovery | Pass on simulated failures | A rejected batch returned 503 with no receipt. Retry created one. Real lost-response and multi-host write failures not executed |

### Commands and outcomes

- `git status --short` was clean initially. `git diff --check` passed. The tracked diff contains 31 files, 5,182 insertions and 1,696 deletions, including the npm lockfile. Thirteen new files including this report were untracked. No commit or push.
- `node --env-file=.env.local scripts/accounts-migration.mjs` passed the live header-only preview. Apply and rollback were not executed.
- `npm.cmd install --save-dev --ignore-scripts --no-audit --no-fund --fetch-retries=3 --prefer-offline --maxsockets=4 eslint@8.57.1 eslint-config-next@14.2.35 prettier@3.5.3` succeeded after a network retry. ESLint 8 matches this Next release and is deprecated. Next lint initially prompted for setup. The added configuration reports unescaped JSX punctuation as warnings. A missing Search import and a missing JSX key were corrected.
- `npm.cmd run lint` exited 0 with 13 warnings. `npm.cmd test` passed 46 of 46 in 6.42 seconds. The original run had 3 failures. The direct invoice assertion and stage-count expectation were updated for Accounts, and missing downstream records now produce dashboard notes.
- `npm.cmd run build` compiled the app including /api/accounts and generated 50 static pages. JavaScript project, no standalone TypeScript script.
- `node tests/run-accounts.cjs` runs the isolated integration suite after building. Some loopback binds failed with EACCES. The successful run used a temporary port. A representative run measured 7–11 ms for Accounts detail, 32 ms for the concurrent handoffs, 18 ms for approval, 17 ms for invoice, 16–17 ms for dispatch, 26 ms for OTD and 16 ms for the register. These local timings exclude real Google latency. A comparable pre-change baseline and production latency were not measured.
- `node -r ./tests/fixture.cjs node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3219` served the browser test. The earlier credit check used port 3218. No console errors were observed on the sampled invoice and completed delivery pages. The Receivables document fit a 1280-pixel viewport with the wide table scrollable internally. A full device matrix was not executed. The final invoice timeline refresh callback was added after the browser run.
- Remaining rollout limits include real Sheets writes, cash-reference conventions, warehouse selection, reviewer permissions, and customer identity quality. The new Receivables queue covers Accounts invoices. Historical balances continue through Payments and the financial summary. The normal dispatch handoff uses the full reserved batch. No new split-invoice or automated credit override facility was introduced.
The final rebuild and HTTP rerun passed after the invoice refresh change. Three completed one-unit dispatches reduced fixture stock from 10 to 7. Duplicate requests produced a single dispatch audit event. Two concurrent ₹50,000 credit approvals against a shared ₹50,000 limit returned one HTTP 200 and one HTTP 400.
