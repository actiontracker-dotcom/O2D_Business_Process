# OTD Business Process – Order & Material Request Synchronization Investigation Report

**Document Title**: Material Request (MR) & Order to Company Automatic Status Synchronization Investigation  
**Project**: OTD Business Management System  
**Date**: December 25, 2026  
**Status**: PHASE 1 Investigation Report Completed (No Code Changes Applied)  

---

## 1. Executive Summary

This report provides an exhaustive technical investigation of the `/orders` module and the `/orders/material-requests` module within the OTD Business Process Management System.

### Core Problem Identified
When an order has an inventory shortage, a Material Request (MR) is created. When the procurement team fills in procurement/vendor details (e.g. **Vendor / Company Name (`Arranging From`)**, **Arrangement Order / PO Number (`Arrangement Order Number`)**, **Arrangement Order Date**, or **Item Arrangements**), the MR details are saved to the `Material_Requests` sheet. However, the parent order continues to display **`Material Required`** on the `/orders` list page and detail view instead of transitioning into the **`Order to Company`** status.

### Root Cause Summary
1. **Parent Order Status Overwrite during Stock Check**:
   In `src/lib/orders/reservationService.js` -> `_executeStockRecalculation()`, whenever stock recalculation runs, if an order has short items (`orderHasShortage = true`), the code explicitly set `targetStatus = LIFECYCLE.MATERIAL_REQUIRED` and overwrote the parent order's stored status in the `Orders` sheet (`Orders['Order Status'] = 'Material Required'`), completely ignoring whether procurement details (`Arrangement Order Number` / `Arranging From`) were saved in `Material_Requests`.
2. **Strict MR Order Filtering in List Query**:
   In `src/lib/orders/ordersService.js` -> `getOrdersPage()`, the `materialAvailabilityStatus` classification and the `wanted === 'order to company'` filter required `orderToCompanyItemsCount > 0`. If `Order_Items['Item Status']` had not been updated or was overwritten during stock recalculations, or if the MR's procurement details were saved on `Material_Requests` without setting `Order_Items['Order to Company Status']`, `getOrdersPage()` defaulted the order back to `Material Required`.
3. **Lack of Coverage Calculation**:
   The system lacked a consolidated procurement coverage calculator that checks whether procurement details (`Arrangement Order Number` or `Arranging From`) exist across all active MRs linked to an order, and whether the total procured quantity covers the shortage quantity.

---

## 2. Existing System Architecture & Module Relationships

### Data Schema & Relationships
The system operates on Google Sheets worksheets via the service layer:

```
┌──────────────────────────┐         1:N         ┌──────────────────────────┐
│      Orders Sheet        ├────────────────────►│    Order_Items Sheet     │
│  - Order ID (PK)         │                     │  - Order Item ID (PK)    │
│  - Order Status          │                     │  - Order ID (FK)         │
│  - Customer Name         │                     │  - Part No (FK)          │
│  - Order Date            │                     │  - Required / Short Qty  │
│  - Total Order Amount    │                     │  - Item Status           │
└────────────┬─────────────┘                     │  - Order to Company Status│
             │                                   └────────────▲─────────────┘
             │ 1:N                                            │
             ▼                                                │
┌──────────────────────────┐                                  │
│ Material_Requests Sheet  ├──────────────────────────────────┘
│  - Material Request ID(PK)│ (linked via Order ID + Order Item ID)
│  - Order ID (FK)         │
│  - Arranging From        │ (Vendor / Company Name)
│  - Arrangement Order No  │ (PO / Procurement Order Number)
│  - Arrangement Order Date│
│  - Details Completed     │ ('Yes' / 'No' - MR completion flag)
│  - Item Arrangement Data │ (JSON string: { [itemKey]: { arrangedQty, remark } })
└──────────────────────────┘
```

#### Key Relationships:
- **`Order ID`**: Links `Orders`, `Order_Items`, and `Material_Requests`.
- **`Order Item ID` / `Part No`**: Identifies specific line items across `Order_Items` and `Material_Requests['Item Arrangement Data']`.
- **1-to-N MR Relationship**: An order can have multiple Material Requests over time (e.g., initial shortage MR, follow-up MR). `findMRByOrder(orderId)` retrieves linked MRs.

---

## 3. Investigation of Specific Fields & Meaning

### 1. `Details Completed` Field
- **Actual Meaning**: A boolean-like string flag (`'Yes'` / `'No'`) set when the MR form is saved. It indicates that the procurement team has reviewed and completed entering arrangement details on the MR form.
- **Critical Finding**: `Details Completed = Yes` indicates form completion, but **does NOT mean physical goods have arrived in the warehouse**. Physical stock arrival is tracked strictly through inventory updates (`INVENTORY` sheet stock inward).

### 2. Procurement Reference Fields
- **`Arranging From`**: Vendor, Supplier, or Company Name from which material is ordered.
- **`Arrangement Order Number`**: PO Number or Procurement Reference Number given by the supplier.
- **`Arrangement Order Date`**: Date on which the PO was placed with the company/vendor.
- **`Item Arrangement Data`**: JSON object storing item-level procurement quantities:
  `{ "ITEM-101-A": { "arrangedQty": 5, "remark": "PO placed with supplier" } }`

---

## 4. Analysis of the Five Business Scenarios

### Scenario 1: Stock Available (100% In-Stock)
- **Condition**: All required items have `shortQty === 0`.
- **Order Status**: `Available` / `Processing`.
- **Filter**: Appears ONLY in `Available` filter and `All` filter.
- **Current vs. Required**: Fully supported by FIFO engine.

### Scenario 2: Stock Not Available – MR Created (Unsubmitted Shortage)
- **Condition**: Items have `shortQty > 0`, MR is created, but no procurement reference (`Arrangement Order Number` / `Arranging From`) or item arrangements (`arrangedQty > 0`) have been saved yet.
- **Order Status**: `Material Required`.
- **Filter**: Appears in `Material Required` filter.
- **Current vs. Required**: Supported.

### Scenario 3: Procurement Order Placed with Company (Full Coverage)
- **Condition**: Shortage = 3 units. MR form is submitted with `Arrangement Order Number` / `Arranging From` and `arrangedQty = 3`.
- **Order Status**: `Order to Company`.
- **Filter**: Appears in `Order to Company` filter. Removed from `Material Required` filter.
- **Current Defect**: Currently remained in `Material Required` because stock recalculation reset parent order status to `Material Required`.
- **Solution**: Calculate procurement coverage across linked MRs. If 100% of shortage is covered by active procurement references, effective status becomes `Order to Company`.

### Scenario 4: Partial Procurement Coverage
- **Example**: Required = 10, Available = 2, Shortage = 8. Procurement ordered qty = 5.
  - 2 units in-stock (`Available`).
  - 5 units under procurement (`Order to Company`).
  - 3 units unsubmitted shortage (`Material Required`).
- **Required Behavior**:
  - Item 1 (5 units under PO): Status = `Order to Company` (Yellow badge).
  - Item 2 (3 units unsubmitted): Status = `Material Required` (Red badge).
  - Parent Order appears in **both `Order to Company` AND `Material Required` filters** (dual-listing for mixed statuses).
- **Architecture Support**: Google Sheets schema (`Order_Items['Item Status']`) fully supports item-level status tracking.

### Scenario 5: Multiple Material Requests per Order
- **Behavior**: System must aggregate `arrangedQty` across all active (non-cancelled) MRs linked to the same `Order ID`.
- **Coverage Formula**:
  `Total Procured Qty = SUM(mr.itemArrangements[itemKey].arrangedQty)`
  - If `Total Procured Qty >= Short Qty`: Item is `Order to Company`.
  - If `Total Procured Qty < Short Qty`: Item has partial coverage (uncovered portion is `Material Required`).

---

## 5. Automatic Inventory Stock Rechecking & Status Transitions

```
                   [Quotation Won / Order Created]
                                  │
                                  ▼
                        [FIFO Stock Check]
                                  │
               ┌──────────────────┴──────────────────┐
               ▼                                     ▼
     [All Stock Available]                 [Material Shortage]
               │                                     │
               ▼                                     ▼
          AVAILABLE                         MATERIAL REQUIRED
               │                                     │
               │                        User fills MR Procurement Form
               │                        (PO Number, Vendor Name, Arranged Qty)
               │                                     │
               │                                     ▼
               │                            ORDER TO COMPANY
               │                                     │
               │                        Godown receives stock inward
               │                        (Inventory Update Event)
               │                                     │
               │                        Automatic FIFO Stock Recheck
               │                        (_executeStockRecalculation)
               │                                     │
               └──────────────────┬──────────────────┘
                                  ▼
                         [Full Required Stock
                         Available (Short = 0)]
                                  │
                                  ▼
                              AVAILABLE
```

---

## 6. Comparison Table: Current vs. Required Implementation

| Feature / Scenario | Current Implementation | Required Implementation | Gap / Status |
|---|---|---|---|
| **View MR Navigation** | Opens `/orders/material-requests/${mrId}` direct detail form. | Same behavior required. | **Working**. |
| **Procurement Validation** | Saved MR fields (`Arranging From`, `Arrangement Order Number`) were saved but did not change parent order status. | Must validate PO Number / Vendor Name / Arranged Qty to transition status to `Order to Company`. | **Gap identified**. |
| **Order Status Sync on MR Save** | `updateMaterialRequest()` called `submitOrderItemsToCompany()`, but `_executeStockRecalculation()` overwritten parent order status back to `Material Required`. | Must calculate procurement coverage. If shortage covered by PO, parent order status = `Order to Company`. | **Gap identified**. |
| **Partial Procurement** | Order level was all-or-nothing. | Item-level statuses: Submitted items = `Order to Company` (Yellow), unsubmitted = `Material Required` (Red). Dual filter listing supported. | **Gap identified**. |
| **Multiple MR Aggregation** | Evaluated latest MR only. | Aggregate `arrangedQty` across all active MRs for the same Order ID. | **Gap identified**. |
| **Godown Inward Auto-Recheck** | Triggered `recheckMaterialRequiredOrders()`. When `shortQty === 0`, item moved to `Ready`. | Same behavior preserved. When `shortQty === 0`, item automatically transitions from `Order to Company` to `Material Available`. | **Working**. |

---

## 7. Required Technical Changes & File-by-File Implementation Plan

### 1. `src/lib/materialRequests/materialRequestsService.js`
- **Function**: `updateMaterialRequest(targetMrId, updates, user)`
- **Change**:
  - Validate procurement submission: Check if `Arrangement Order Number`, `Arranging From`, or `itemArrangements` (`arrangedQty > 0`) exist.
  - Extract the specific item IDs covered by procurement.
  - Call `submitOrderItemsToCompany({ orderId, itemIds, user })`.
  - Trigger `recalculateAllStockReservations({ forceFresh: true, user })`.

### 2. `src/lib/orders/reservationService.js`
- **Function**: `_executeStockRecalculation()`
- **Change**:
  - Read active MRs for each order.
  - Calculate procurement coverage per item.
  - If `shortQty > 0` AND item is covered by PO / MR arrangement (`isOrderToCompanyItem`):
    Set `itemStatus = 'Order to Company'`.
  - If ALL shortage items in the order are covered by PO / MR arrangements:
    Set parent order effective status = `Order to Company` (instead of forcing `Material Required`).

### 3. `src/lib/orders/ordersService.js`
- **Function**: `getOrdersPage({ status })`
- **Change**:
  - Update `wanted === 'material required'`: Filter orders containing items with unsubmitted shortages (`shortQty > 0` and NOT `Order to Company`).
  - Update `wanted === 'order to company'`: Filter orders containing items with `Order to Company` status AND `hasShortage === true`.
  - Update order row `materialAvailabilityStatus`: If all shortages are covered by PO / `Order to Company`, set status = `Order to Company` (Yellow badge).

### 4. `src/components/orders/OrderDetailPageClient.jsx` & `OrdersPageClient.jsx`
- **Change**:
  - Ensure single **Order to Company** button (`<button onClick={handleOpenOrderToCompanyForm}> Order to Company </button>`) appears when order has unsubmitted shortages.
  - Display Yellow `Order to Company` badges for submitted items, Red `Material Required` badges for unsubmitted short items, Green `Material Available` badges for in-stock items.
  - Display saved MR procurement details card (Vendor, PO Number, PO Date, ETA, Transporter, Tracking ID) when `materialRequest` exists.

---

## 8. Potential Risks & Backward Compatibility
- **Zero Schema Changes**: Uses existing Google Sheets columns (`SHEET_NAMES.MATERIAL_REQUESTS`, `SHEET_NAMES.ORDER_ITEMS`, `SHEET_NAMES.ORDERS`).
- **No Data Loss**: Existing historical MR records and orders remain 100% intact.
- **Idempotency**: All stock recalculations and status sync operations are idempotent and mutex-protected (`stockReservationMutex`).

---

## 9. Next Steps
This Phase 1 Investigation Report is complete. Upon your explicit review and approval, I will proceed with Phase 2 & 3 implementation, run `npm run build`, and deliver the final verification report.
