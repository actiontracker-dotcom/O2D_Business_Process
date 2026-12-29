// Additive only. Existing header positions and unknown columns are preserved.
export const fulfillmentColumns = {
  Orders: ['Fulfillment Mode', 'Fulfillment Status', 'Accounts Approval Scope', 'Last Fulfillment Update'],
  Order_Items: ['Invoiced Qty', 'Dispatched Qty', 'Delivered Qty', 'Pending Invoice Qty', 'Pending Dispatch Qty', 'Pending Delivery Qty', 'In Transit Qty', 'Item Fulfillment Status'],
  Invoices: ['Invoice Sequence', 'Fulfillment Mode', 'Accounts Approval Status', 'Accounts Approved By', 'Accounts Approved Date', 'Operation ID'],
  Invoice_Items: ['Order Item ID', 'Operation ID'],
  Payments: ['Operation ID'],
  Dispatch: ['Items Detail', 'Operation ID'],
  Delivery: ['Operation ID'],
  Dispatch_Items: ['Dispatch Item ID', 'Dispatch ID', 'Invoice ID', 'Invoice Item ID', 'Order ID', 'Order Item ID', 'Part No', 'Description', 'UOM', 'Dispatched Qty', 'Stock Location', 'Status', 'Created By', 'Created Date', 'Updated Date', 'Operation ID', 'Remark'],
  Delivery_Items: ['Delivery Item ID', 'Delivery ID', 'Dispatch ID', 'Dispatch Item ID', 'Invoice ID', 'Invoice Item ID', 'Order ID', 'Order Item ID', 'Part No', 'Description', 'UOM', 'Delivered Qty', 'Delivery Status', 'Verified By', 'Verification Date', 'Created By', 'Created Date', 'Updated Date', 'Operation ID', 'Remark'],
};
export function schemaPreview(headers) {
  const issues = [];
  for (const [sheet, required] of Object.entries(fulfillmentColumns)) {
    const cols = headers[sheet];
    if (!cols) { issues.push({ sheet, missingSheet: true, missing: required }); continue; }
    const normalized = cols.map(c => String(c).trim().toLowerCase());
    const missing = required.filter(c => !normalized.includes(c.toLowerCase()));
    const duplicates = cols.filter((c, i) => normalized.indexOf(normalized[i]) !== i);
    if (missing.length || duplicates.length) issues.push({ sheet, missing, duplicates });
  }
  return { ready: issues.length === 0, issues };
}
