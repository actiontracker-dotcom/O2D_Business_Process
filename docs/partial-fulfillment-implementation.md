# Partial fulfillment implementation and verification

Date: 28 December 2026. Scope: local implementation only. No commit, push, deployment, production business-data mutation, or historical backfill was performed.

**Status: implemented and tested locally, but not production-ready.** Production activation remains disabled. Cross-instance behavior has been tested with independent snapshots against the isolated Google API mock, not against concurrent live Sheets writers. Browser visual/console/responsive verification was blocked by local-server connectivity. The remaining limitations below are substantive and must be resolved before activation.

## 1. Architecture findings and root causes

The application is Next.js 14 App Router with React, Tailwind, Lucide icons, Google Sheets data services, module permissions, and a custom session implementation. Existing services own Orders, Accounts, invoices, payments, dispatch, delivery, procurement, notifications, and reporting. Tests use Node's test runner and a mock-backed Next server.

The existing Accounts workflow already builds atomic multi-sheet Google `batchUpdate` requests and uses an `O2D_Accounts_Revision` named range to reject competing snapshots. That request builder is reused. The existing FIFO planner is retained and extended, rather than introducing another allocator.

Identified assumptions and defects included:

- Accounts approval stored one invoice/dispatch reference and required a fully reserved, wholly uninvoiced order.
- Several module filters excluded downstream orders, making their remaining shortages inaccessible.
- Reservation recalculation excluded post-invoice orders, so partially delivered remainder quantities could not participate.
- Legacy dispatch and delivery updated cumulative quantities independently; legacy stock deduction could hide failures and assume one warehouse.
- Delivery GET could create records. Invoice-item GET could create a sheet.
- Receivables could treat an uninvoiced order's total as billed outstanding.
- Order-to-Company submission treated the header descriptor array as a keyed object and supplied the wrong updateRows shape.
- Legacy reservation transfer chose the first matching Part No, which is ambiguous with repeated part numbers.
- The older Sheets helpers still use process-local write serialization. Not every legacy/external writer participates in the revision protocol.

## 2. Implemented architecture

The original Orders and Order_Items records remain the master. Managed fulfillment uses multiple invoice, dispatch, and delivery records under the same Order ID. The new transaction planner validates exact Order Item ID, Invoice Item ID, and Dispatch Item ID relationships. New transactions use unique IDs and Operation IDs; the existing Accounts invoice-number format is retained, with Invoice Sequence separate.

`model.mjs` derives cumulative and pending quantities from transaction rows. It excludes cancelled/reversed records, only counts verified delivery records with verification metadata, checks parent/item quantity limits, reports duplicate IDs and inconsistent historical quantities, and checks completion per original line. Duplicate Part Nos and decimal quantities are supported. Legacy Items Detail is not counted in addition to item-sheet rows.

`commands.mjs` implements scoped requests, Accounts approval/hold/resume, invoicing, payments and verification, dispatch, receipt and POD verification, cancellation, unused manual-reservation release, and authorized dispatch reversal. The operation receipt is stored in Activity_Log in the same atomic batch. A repeated operation returns its prior result; using the same operation ID for a different request is rejected.

`service.js` reads fresh metadata and table values, validates schema, invokes the planner, reconciles stock through the existing FIFO planner, then commits one batch. A timeout is treated as an uncertain result; callers retry the same Operation ID rather than inventing a new one. The UI preserves the Operation ID for retries while the request remains unchanged.

## 3. Schema and migration

The canonical application schema now includes the 16 requested tables, all requested fulfillment columns, and Dispatch_Items / Delivery_Items identifiers and prefixes. Existing MR arrangement columns and reservation/reconciliation columns are also represented correctly. Unknown headers and their positions are preserved by targeted writes.

The live read-only schema check succeeded. Both new item tables and requested columns are present. The spreadsheet also contains the existing Customer_Credit_Policies tab; it was preserved.

The read-only reconciliation preview inspected one existing order: zero blocking issues and one warning for a legacy invoice item linked by unique part/UOM. See [saved migration preview](fulfillment-migration-preview.json). This is an observation of the connected sheet at that time, not a guarantee about subsequent edits.

`scripts/fulfillment-migration.mjs` defaults to preview. Its optional `--apply` only appends missing headers or creates missing new tabs. It does not rewrite headers or backfill historical quantities. `--apply` was **not** executed. Ambiguous historical invoice links and legacy dispatched/received quantities without reliable item records are blocked for reconciliation; no missing historical transactions are fabricated.

## 4. APIs and UI

| Endpoint | Behavior |
| --- | --- |
| `POST /api/orders/check-stock` | Authorized all-order stock recalculation; fresh snapshot, shared FIFO, batched writes, summary and measured duration. Activation-gated. |
| `GET /api/fulfillment?orderId=...` | Read-only schema, financial, quantity, history, and reconciliation preview. Omitting orderId lists orders. |
| `POST /api/fulfillment` | Operation-ID-backed mutations, with action-specific module permissions. Activation-gated. |
| `POST /api/cron/recheck-stock` | Existing automatic stock recalculation entry point. |
| `GET /api/cron/recheck-stock` | Returns 405; schedulers must use authenticated POST. |

The Orders toolbar has Check Stock, a spinner, Checking Stock... text, repeated-click protection, error feedback, and a completion summary. It refreshes the current list/counts and publishes a refresh event to fulfillment panels.

Fulfillment panels are integrated into order details, Accounts, Receivables, invoices, payments, dispatch, delivery, and the existing Partial Deliver routes. They display line-level quantities with UOM, original/invoiced/unbilled/received/outstanding amounts, scope approval status, authorized actions, and invoice/payment/dispatch/delivery/MR history. Full or Partial selection and customer delivery-terms confirmation are supported.

The older forms reject managed records rather than independently changing their cumulative quantities. Historical records remain readable through their existing modules. The Partial Deliver list includes managed fulfillment before the first receipt as well as completed history. Managed partially delivered orders remain in the dashboard's active Delivery bucket until all required items are delivered.

## 5. Stock, procurement, and reversal behavior

- Automatic Won quotation stock checks and inventory-refresh rechecks retain the same centralized recalculation entry point. Existing HTTP regression verified automatic Available and Material Required outcomes without clicking the manual button.
- FIFO dates are normalized before sorting; existing date/Order ID priority is retained.
- For managed orders, Reserved Qty represents outstanding physical reservation. Required remaining stock is Ordered minus Dispatched. Valid invoice commitments are protected before manual overrides and ordinary FIFO allocation.
- Already dispatched quantities are never reserved again. Managed shortages continue through invoicing and partial delivery. Replenishment reserves only the remainder.
- Stock and MR changes use the existing planner in the same transaction batch. MR procurement fields remain untouched by stock reconciliation.
- Arranged and unarranged managed shortages are separately recorded in MR availability detail. Only numeric arranged quantities qualify for Company submission; a remark alone is insufficient.
- Dispatch deducts the selected physical warehouse and writes its item transactions atomically. Delivery does not deduct stock.
- Dispatch reversal requires Admin, a reason, and no active receipt. It restores only the original location and quantities once, and reruns allocation. Verified receipts require a separate return workflow and are deliberately not reversed here.
- Invoice cancellation requires no active dispatch or payment allocation. It releases unused reservations without restoring physical stock. Manual release never releases valid invoice commitments. FIFO may reserve released uncommitted stock again according to normal priority.
- Legacy ambiguous Part No reservation transfers are refused. Legacy transfers into/out of managed orders are refused.

## 6. Accounts and financial rules

Each fulfillment scope requires its own Accounts approval. A previous batch does not authorize a future one. Scope snapshots detect changed order prices, quantities, customer, or terms.

Immediate-payment scopes require verified advance payment before approval. Partial-payment scopes require their minimum verified advance; credit scopes use explicit configured customer policies. Scoped advances are assigned to exactly one invoice during invoice creation. Existing unassigned legacy advances require reconciliation before a new scope is started.

Dispatch rechecks the relevant invoice's approval, minimum verified payment, approved credit amount, pending payment records, and due date. Verified collections remain possible after delivery. Unbilled value is not invoice receivable outstanding. Cancellation/reversal cannot quietly invalidate completed fulfillment.

Invoice amounts allocate the existing line net/basic/GST totals proportionally by selected quantity, using cumulative rounding so the final batch receives the remainder. Applicable order-level extra value is allocated once. Original quantities and total order amount are never rewritten by fulfillment. Non-reconciling historical line/order amounts block processing.

**Policy limitation:** new scoped credit currently requires `O2D_CREDIT_POLICY` configuration; the older Accounts flow allows direct approval without this configuration. Production business-policy alignment and the existing Customer_Credit_Policies tab integration remain required. No default credit limit is invented.

## 7. Verification evidence

All business tests use isolated in-memory tables and mock Google clients. Email sending is disabled. No fake business records were inserted into production.

| Verification | Evidence/result |
| --- | --- |
| Unit/regression suite | 62 tests passed, zero failed; [log](fulfillment-unit-tests.log). |
| New HTTP end-to-end cycle | 30 quantities, verified advances, first invoice, dispatch, verified receipt, remaining stock arrival, 20 quantities, second approval/invoice/dispatch/receipt, same Order ID, final Delivered and zero outstanding; [log](fulfillment-http-tests.log). |
| Existing Accounts HTTP regression | Full immediate/partial/credit flows, duplicate requests, automatic Won stock checks, legacy continuation, partial delivery, permissions, failure retry and audit checks passed; [log](fulfillment-accounts-regression.log). |
| Transaction conflict/retry tests | Independent stale snapshots cannot both commit; simulated response loss followed by identical Operation ID produces no duplicate rows. |
| Read-only API regression | Orders, Accounts, Partial Deliver, Fulfillment, invoices, dispatch, delivery, and payments GET requests left fixture database unchanged. |
| Module route regression | Authenticated HTTP 200 rendering checked for Orders, Accounts, Receivables, invoices, payments, dispatch, delivery, Partial Deliver, Status, Inventory, OTD Dashboard, and User Management. |
| Schema check | Read-only production check and reconciliation preview passed with one legacy-link warning. |
| Lint | No ESLint warnings/errors; [log](fulfillment-lint.log). |
| Build | Production build passed; all 51 static pages generated. See [build log](fulfillment-build.log). No suppression flags added. |
| Diff | `git diff --check` passed; pre-existing `.idea/workspace.xml` edit left untouched. |
| Browser visual/responsive/console | Not verified: browser navigation to the isolated local server timed out. HTTP route rendering is not a substitute for this check. |

Specific automated cases cover full fulfillment, 30+20 partial batches, zero/partial/full availability, FIFO competition, repeated checks, manual reservation behavior, scope holds and resume, partial and verified advances, credit clearance, multiple dispatches, receipt of 8/10 with 2 remaining, duplicate part numbers, decimal quantities, mixed UOM completion, over/negative/unknown/duplicate selection rejection, missing schema, unauthorized users, cancellation, one-time restoration, historical ambiguity, and partial dashboard classification.

Performance is measured only in fixtures: manual stock request timings are recorded in the saved HTTP log alongside the final end-to-end run. These include local HTTP overhead and mocked Sheets calls. They are **not production latency estimates**. Unit test durations are included in the test log. No production mutation was run for benchmarking.

## 8. Deployment blockers and required work

1. **Shared-writer coordination is incomplete.** New fulfillment, FIFO batch commits, Accounts batch commits, and Company submission share the revision protocol. Older generic Sheets writes, legacy transfers, imports, and any external editors/scripts are not all coordinated. Do not set `O2D_COORDINATED_WRITERS=confirmed` until those paths are migrated or a single authoritative mutation coordinator owns all writes. The existing in-memory locks do not solve this.
2. **Inventory ownership must be confirmed.** The app reads the Inventory worksheet and can edit warehouse columns locally, but this repository cannot prove an external system will not overwrite a confirmed dispatch deduction. New fulfillment requires `O2D_INVENTORY_AUTHORITY=local`. External synchronization needs an agreed stock-movement/reconciliation contract first.
3. **Run a separate-sheet concurrency test.** Mock tests cover the intended protocol, not live Google behavior or external edits. Validate competing stock checks, invoice/dispatch writes, imports, lost responses, and retry recovery against a non-production spreadsheet.
4. **Finish browser acceptance.** Verify the Check Stock loading/error/refresh UI, scoped actions, mobile layout, and browser console with the test server reachable from the browser.
5. **Align scoped credit policy and receivables UI.** New panels expose invoice balances and histories; the older Accounts table is still based on its legacy Accounts Record. Customer-policy tab integration and business acceptance of the scoped policy are outstanding.
6. **Legacy transitions and ancillary workflows.** Managed transactions use the new panels. Legacy manual reservation transfer is blocked for managed orders; a dedicated exact-item transfer flow is not implemented. Partial item cancellation and verified-delivery returns are not implemented. Existing notification/document services remain in place, but new command events are not yet connected to the email outbox; outbound SMTP and document-upload behavior were not tested. No historical dispatch/delivery backfill was performed.
7. **Update scheduling.** Stock cron calls must use authenticated POST. A GET-based scheduler must be changed before deployment to preserve scheduled checks.
8. **Approval before production writes/deployment.** Review this diff and the migration preview. Re-run the preview after external changes. Any production migration/backfill or deployment requires the user's explicit authorization.

Only after these items are resolved should `O2D_FULFILLMENT_ENABLED=true` be considered. The three activation settings are deliberately unset/false in `.env.example`; `.env.local` was not changed. The visible Check Stock button returns an activation-review error until coordinated writers are confirmed.

Google documents that spreadsheet batchUpdate subrequests are validated and applied atomically. That guarantee does not protect against writers outside the application's coordination protocol: [Google Sheets batchUpdate reference](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate).

## 9. Reproduction commands

```powershell
npm test
npm run lint
npm run build
node tests/run-accounts.cjs
node tests/run-fulfillment.cjs
# Read-only; uses configured spreadsheet credentials:
node --env-file=.env.local scripts/fulfillment-migration.mjs
```

The production-write variant `--apply` is intentionally not part of these verification commands.

## 10. File inventory

See [modified and added files](fulfillment-files.txt). Core new files are under `src/lib/fulfillment`, the two new API routes, `FulfillmentPanel.jsx`, the additive migration preview script, and isolated tests. Existing services were extended at their integration boundaries. The existing `.idea/workspace.xml` change is unrelated and was not edited by this task.
