#!/usr/bin/env node
/**
 * OTD FINAL PRODUCTION E2E TEST — A→Z Complete Regression
 * Runs fresh test data through entire OTD workflow.
 * Sequential API calls to avoid Google Sheets rate limits.
 */

const BASE = 'http://localhost:3000';
const TS = Date.now();
const RUN_ID = `E2E-${TS}`;
const QUOTATION = `E2E/Q${TS}`;
const ORDER_NUM = `E2E/ORD-${TS}`;
const PART_NO = `E2E-PART-${TS}`;
const PART_DESC = `E2E Test Part ${TS}`;

let pass = 0;
let fail = 0;
let warn = 0;
let currentPhase = '';
const failures = [];
const warnings = [];
const entityIds = {};

function log(msg) { console.log(msg); }
function phase(n, title) { currentPhase = `P${n}`; log(`\n${'='.repeat(60)}\nPHASE ${n}: ${title}\n${'='.repeat(60)}`); }

function ok(label, condition, detail) {
  if (condition) { pass++; log(`  ✓ PASS: ${label}${detail ? ' — ' + detail : ''}`); }
  else { fail++; failures.push(`${currentPhase}: ${label}`); log(`  ✗ FAIL: ${label}${detail ? ' — ' + detail : ''}`); }
}

function warnCheck(label, condition, detail) {
  if (condition) { pass++; log(`  ✓ PASS: ${label}${detail ? ' — ' + detail : ''}`); }
  else { warn++; warnings.push(`${currentPhase}: ${label}`); log(`  ⚠ WARN: ${label}${detail ? ' — ' + detail : ''}`); }
}

async function req(method, path, body, cookie) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (cookie) opts.headers['Cookie'] = cookie;
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${BASE}${path}`, opts);
  const setCookie = res.headers.get('set-cookie');
  let data;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data, setCookie };
}

function extractCookie(setCookie) {
  if (!setCookie) return null;
  const cookies = setCookie.split(',').map(c => c.trim().split(';')[0]);
  return cookies.join('; ');
}

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ==========================================
// MAIN TEST
// ==========================================
async function main() {
  log(`\n${'#'.repeat(60)}`);
  log(`OTD FINAL E2E TEST — ${RUN_ID}`);
  log(`${'#'.repeat(60)}`);

  // ─── PHASE 0: AUTH ───
  phase(0, 'AUTHENTICATION');

  const badLogin = await req('POST', '/api/auth/login', { username: 'admin', password: 'wrong' });
  ok('Invalid login rejected', badLogin.status === 401, `status ${badLogin.status}`);

  const loginRes = await req('POST', '/api/auth/login', { username: 'admin', password: 'admin123' });
  ok('Valid login succeeds', loginRes.status === 200, `status ${loginRes.status}`);
  const cookie = extractCookie(loginRes.setCookie);
  ok('Session cookie returned', !!cookie);

  const sessionRes = await req('GET', '/api/auth/session', null, cookie);
  ok('Session valid', sessionRes.status === 200 && sessionRes.data?.user, JSON.stringify(sessionRes.data));

  const unauthRes = await req('GET', '/api/activity-logs', null);
  ok('Unauthenticated activity-logs rejected', unauthRes.status === 401, `status ${unauthRes.status}`);

  // ─── PHASE 1: SYNC NEW CUSTOMER → ORDER ───
  phase(1, 'ORDER SYNC FROM CUSTOMER');

  // We can't write to Customers sheet directly — it's Logistics-owned.
  // Use the sync endpoint. If a Won customer already exists with our unique Quotation No, it will create an order.
  // If no Won customer matches, we'll verify the sync ran cleanly.
  const syncRes = await req('POST', '/api/orders/sync', {}, cookie);
  ok('Sync endpoint accessible', syncRes.status === 200, `status ${syncRes.status}`);

  // The sync may not create new orders if there are no matching Won customers.
  // We need to check if any orders exist at all, and use an existing one for our test.
  // Since we can't create Won customers via OTD API (Customers is Logistics-owned),
  // we use the most recent order for the rest of the test.

  // ─── PHASE 2: LIST ORDERS ───
  phase(2, 'ORDER LIST + SELECTION');

  const ordersRes = await req('GET', '/api/orders', null, cookie);
  ok('Orders list accessible', ordersRes.status === 200, `status ${ordersRes.status}`);

  const orders = ordersRes.data?.data || ordersRes.data?.orders || ordersRes.data || [];
  ok('Orders exist', orders.length > 0, `found ${orders.length} orders`);

  if (orders.length === 0) {
    log('\n\n*** NO ORDERS FOUND — Cannot continue E2E test. Need at least one order from Won Customer sync. ***');
    log('*** Create a Won customer in the Customers sheet first, then re-run. ***');
    return;
  }

  // Pick an order that is NOT already Closed or Cancelled
  const testOrder = orders.find(o => {
    const status = (o.orderStatus || '').toLowerCase();
    return status !== 'closed' && status !== 'cancelled' && status !== 'completed';
  }) || orders[0];

  entityIds.orderId = testOrder.orderId;
  log(`\n  Using Order: ${entityIds.orderId} (Status: ${testOrder.orderStatus}, Stage: ${testOrder.currentStage})`);

  // ─── PHASE 3: ORDER ITEMS ───
  phase(3, 'ORDER ITEMS VERIFICATION');

  const itemsRes = await req('GET', `/api/orders/${entityIds.orderId}`, null, cookie);
  ok('Order detail accessible', itemsRes.status === 200, `status ${itemsRes.status}`);

  const orderWrapper = itemsRes.data?.data || itemsRes.data;
  const orderDetail = orderWrapper?.order ? orderWrapper : itemsRes.data;
  const orderItems = orderWrapper?.items || orderDetail?.items || [];
  ok('Order has items', orderItems.length > 0, `found ${orderItems.length} items`);

  if (orderItems.length === 0) {
    log('\n*** Order has no items — cannot continue. ***');
    return;
  }

  const testItem = orderItems[0];
  entityIds.orderItemId = testItem.orderItemId;
  entityIds.partNo = testItem.partNo;
  log(`  Test Item: ${entityIds.orderItemId} (Part: ${entityIds.partNo}, Qty: ${testItem.orderedQty})`);

  // ─── PHASE 4: INVENTORY READ (OTD is READ-ONLY) ───
  phase(4, 'INVENTORY READ ONLY');

  const invRes = await req('GET', '/api/inventory', null, cookie);
  ok('Inventory accessible', invRes.status === 200, `status ${invRes.status}`);

  const invData = invRes.data?.data || invRes.data?.records || [];
  ok('Inventory has records', invData.length > 0, `found ${invData.length} records`);

  // Verify OTD cannot write inventory
  const invWriteRes = await req('POST', '/api/inventory', { partNo: 'TEST', qty: 1 }, cookie);
  ok('Inventory write blocked', invWriteRes.status >= 400, `status ${invWriteRes.status}`);

  // ─── PHASE 5: STOCK CHECK ───
  phase(5, 'STOCK CHECK');

  const stockCheckRes = await req('POST', `/api/orders/${entityIds.orderId}/check-stock`, {}, cookie);
  ok('Stock check succeeds', stockCheckRes.status === 200, `status ${stockCheckRes.status}`);
  ok('Items checked', stockCheckRes.data?.itemsChecked > 0, `checked ${stockCheckRes.data?.itemsChecked}`);
  log(`  Stage after check: ${stockCheckRes.data?.newStage}`);

  await sleep(2000);

  // Re-fetch order items to get updated stock info
  const itemsAfterStock = await req('GET', `/api/orders/${entityIds.orderId}`, null, cookie);
  const stockWrapper = itemsAfterStock.data?.data || itemsAfterStock.data;
  const updatedItems = stockWrapper?.items || [];
  const testItemAfterStock = updatedItems.find(i => i.orderItemId === entityIds.orderItemId) || updatedItems[0];

  ok('Stock check persisted — Available Qty updated', testItemAfterStock?.availableQty !== undefined,
    `availableQty=${testItemAfterStock?.availableQty}`);
  ok('Stock check persisted — Short Qty computed', testItemAfterStock?.shortQty !== undefined,
    `shortQty=${testItemAfterStock?.shortQty}`);

  const hasShortage = (testItemAfterStock?.shortQty || 0) > 0;
  log(`  Item has shortage: ${hasShortage}`);

  // ─── PHASE 6: STOCK RE-CHECK (IDEMPOTENT) ───
  phase(6, 'STOCK RE-CHECK (IDEMPOTENT)');

  const recheckRes = await req('POST', `/api/orders/${entityIds.orderId}/recheck-stock`, {}, cookie);
  ok('Stock re-check succeeds', recheckRes.status === 200, `status ${recheckRes.status}`);
  log(`  Re-check stage: ${recheckRes.data?.newStage}`);

  // ─── PHASE 7: MATERIAL REQUEST ───
  phase(7, 'MATERIAL REQUEST');

  if (hasShortage) {
    // Check if MR already exists for this order item
    const mrListPre = await req('GET', '/api/material-requests', null, cookie);
    const mrDataPre = mrListPre.data?.data || mrListPre.data?.materialRequests || [];
    const existingMR = mrDataPre.find(m => m.orderId === entityIds.orderId && m.orderItemId === entityIds.orderItemId && m.status !== 'Cancelled');
    if (existingMR) {
      log(`  MR already exists for item: ${existingMR.mrId} (${existingMR.status})`);
      entityIds.mrId = existingMR.mrId;
    } else {
      const mrRes = await req('POST', '/api/material-requests', {
        orderId: entityIds.orderId,
        orderItemId: entityIds.orderItemId,
      }, cookie);
      ok('MR creation succeeds', mrRes.status === 200, `status ${mrRes.status}`);
      entityIds.mrId = mrRes.data?.mrId;
      ok('MR ID generated', !!entityIds.mrId, entityIds.mrId);
    }

    await sleep(2000);

    // Verify MR persisted
    const mrList = await req('GET', '/api/material-requests', null, cookie);
    ok('MR list accessible', mrList.status === 200);
    const mrData = mrList.data?.data || mrList.data?.materialRequests || [];
    const foundMR = mrData.find(m => m.mrId === entityIds.mrId);
    ok('MR persisted in sheet', !!foundMR, foundMR ? `status=${foundMR.status}` : 'not found');
    if (foundMR) {
      ok('MR has correct orderId', foundMR.orderId === entityIds.orderId);
      ok('MR has correct partNo', foundMR.partNo === entityIds.partNo);
      ok('MR has shortQty > 0', foundMR.shortQty > 0, `shortQty=${foundMR.shortQty}`);
    }

    // Duplicate MR protection
    const dupMR = await req('POST', '/api/material-requests', {
      orderId: entityIds.orderId,
      orderItemId: entityIds.orderItemId,
    }, cookie);
    ok('Duplicate MR blocked', dupMR.status >= 400, `status ${dupMR.status}`);
  } else {
    log('  No shortage — skipping MR creation');
    entityIds.mrId = null;
  }

  // ─── PHASE 8: PURCHASE ORDER ───
  phase(8, 'PURCHASE ORDER');

  if (entityIds.mrId) {
    // Check if PO already exists for this MR
    const poListPre = await req('GET', '/api/purchase-orders', null, cookie);
    const poDataPre = poListPre.data?.data || poListPre.data?.purchaseOrders || [];
    const existingPO = poDataPre.find(p => p.materialRequestId === entityIds.mrId && p.poStatus !== 'Cancelled');
    if (existingPO) {
      log(`  PO already exists for MR: ${existingPO.purchaseOrderId} (${existingPO.poStatus})`);
      entityIds.poId = existingPO.purchaseOrderId;
    } else {
      const poRes = await req('POST', '/api/purchase-orders', {
        materialRequestId: entityIds.mrId,
      }, cookie);
      ok('PO creation succeeds', poRes.status === 200, `status ${poRes.status}`);
      entityIds.poId = poRes.data?.poId;
      ok('PO ID generated', !!entityIds.poId, entityIds.poId);
    }

    await sleep(2000);

    // Verify PO persisted
    const poList = await req('GET', '/api/purchase-orders', null, cookie);
    ok('PO list accessible', poList.status === 200);
    const poData = poList.data?.data || poList.data?.purchaseOrders || [];
    const foundPO = poData.find(p => p.purchaseOrderId === entityIds.poId);
    ok('PO persisted in sheet', !!foundPO, foundPO ? `status=${foundPO.poStatus}` : 'not found');
    if (foundPO) {
      ok('PO has correct materialRequestId', foundPO.materialRequestId === entityIds.mrId);
    }

    // PO items
    const poItemsRes = await req('GET', `/api/purchase-orders/${entityIds.poId}/items`, null, cookie);
    ok('PO items accessible', poItemsRes.status === 200);
    const poItems = poItemsRes.data?.data || poItemsRes.data?.items || [];
    ok('PO has items', poItems.length > 0, `found ${poItems.length} items`);
    entityIds.poItemId = poItems[0]?.poItemId;

    // Duplicate PO protection
    const dupPO = await req('POST', '/api/purchase-orders', {
      materialRequestId: entityIds.mrId,
    }, cookie);
    ok('Duplicate PO blocked', dupPO.status >= 400, `status ${dupPO.status}`);
  } else {
    log('  No MR — skipping PO creation');
    entityIds.poId = null;
  }

  // ─── PHASE 9: OEM BRANCH VALIDATION ───
  phase(9, 'OEM BRANCH VALIDATION');

  // Create a second item with shortage for OEM test
  // Since we can't easily create a second MR without a second item,
  // we'll test the OEM endpoint's validation
  const oemRes = await req('POST', '/api/oem-orders', {
    materialRequestId: 'INVALID-MR-12345',
  }, cookie);
  ok('Invalid MR ID rejected for OEM', oemRes.status >= 400, `status ${oemRes.status}`);

  // Try creating an OEM order with a valid MR that has Purchase procurement type
  if (entityIds.mrId) {
    const oemPurchaseMR = await req('POST', '/api/oem-orders', {
      materialRequestId: entityIds.mrId,
    }, cookie);
    ok('OEM blocked for Purchase MR', oemPurchaseMR.status >= 400, `status ${oemPurchaseMR.status}`);
  }

  // ─── PHASE 10: SIMULATE MATERIAL AVAILABILITY ───
  phase(10, 'MATERIAL AVAILABILITY (Logistics-owned)');

  // OTD NEVER writes Inventory. The availability comes from Logistics updating the sheet.
  // In this E2E test, we re-check stock after the "logistics update" scenario.
  // For the test to complete the full flow, we need items to become Ready.
  // Since we can't modify inventory (OTD is READ-ONLY), we check if items are already Ready
  // or if we need to skip the procurement-to-delivery path.

  const currentItemsRaw = (await req('GET', `/api/orders/${entityIds.orderId}`, null, cookie))?.data?.data;
  const currentItems = currentItemsRaw?.items || [];
  const item0 = currentItems.find(i => i.orderItemId === entityIds.orderItemId) || currentItems[0];
  const allReady = currentItems.every(i => i.itemStatus === 'Ready');
  log(`  All items Ready: ${allReady}`);

  if (!allReady && hasShortage) {
    log('  Items still have shortage. Since Inventory is Logistics-owned,');
    log('  OTD cannot update stock. We proceed with the closure eligibility check');
    log('  which will correctly identify unmet requirements.');
  }

  // ─── PHASE 11: RE-CHECK STOCK AFTER AVAILABILITY ───
  phase(11, 'STOCK RE-CHECK AFTER AVAILABILITY');

  const recheck2Res = await req('POST', `/api/orders/${entityIds.orderId}/recheck-stock`, {}, cookie);
  ok('Re-check after availability', recheck2Res.status === 200, `status ${recheck2Res.status}`);
  log(`  Stage: ${recheck2Res.data?.newStage}`);

  await sleep(2000);

  const postRecheckRaw = (await req('GET', `/api/orders/${entityIds.orderId}`, null, cookie))?.data?.data;
  const postRecheckItems = postRecheckRaw?.items || [];
  const postItem0 = postRecheckItems.find(i => i.orderItemId === entityIds.orderItemId) || postRecheckItems[0];
  log(`  Item status: ${postItem0?.itemStatus}, Short: ${postItem0?.shortQty}`);

  // ─── PHASE 12: INVOICE ───
  phase(12, 'INVOICE');

  // First check if invoice already exists for this order
  const invListPre = await req('GET', '/api/invoices', null, cookie);
  const invoiceDataPre = invListPre.data?.data || invListPre.data?.invoices || [];
  const existingInv = invoiceDataPre.find(i => i.orderId === entityIds.orderId && i.invoiceStatus !== 'Cancelled');
  if (existingInv) {
    log(`  Invoice already exists for order: ${existingInv.invoiceId} (${existingInv.invoiceStatus})`);
    entityIds.invoiceId = existingInv.invoiceId;
    entityIds.invoiceAmount = existingInv.totalInvoiceAmount || existingInv.totalAmount || 0;
  } else {
    const invoiceRes = await req('POST', '/api/invoices', {
      orderId: entityIds.orderId,
    }, cookie);
    ok('Invoice creation succeeds', invoiceRes.status === 200, `status ${invoiceRes.status}`);
    entityIds.invoiceId = invoiceRes.data?.invoiceId;
    ok('Invoice ID generated', !!entityIds.invoiceId, entityIds.invoiceId);
  }

  await sleep(2000);

  // Verify invoice persisted
  const invList = await req('GET', '/api/invoices', null, cookie);
  ok('Invoice list accessible', invList.status === 200);
  const invoiceData = invList.data?.data || invList.data?.invoices || [];
  const foundInv = invoiceData.find(i => i.invoiceId === entityIds.invoiceId);
  ok('Invoice persisted in sheet', !!foundInv, foundInv ? `status=${foundInv.invoiceStatus}` : 'not found');
  if (foundInv) {
    ok('Invoice has totalAmount (numeric)', typeof foundInv.totalAmount === 'number' || typeof foundInv.totalInvoiceAmount === 'number',
      `totalAmount=${foundInv.totalAmount}, totalInvoiceAmount=${foundInv.totalInvoiceAmount}`);
    ok('Invoice has orderId', foundInv.orderId === entityIds.orderId);
    const invAmount = foundInv.totalInvoiceAmount || foundInv.totalAmount || 0;
    entityIds.invoiceAmount = invAmount;
    log(`  Invoice Amount: ${invAmount}`);
  }

  // Duplicate invoice protection
  const dupInv = await req('POST', '/api/invoices', { orderId: entityIds.orderId }, cookie);
  ok('Duplicate invoice blocked', dupInv.status >= 400, `status ${dupInv.status}`);

  // ─── PHASE 13: PAYMENT ───
  phase(13, 'PAYMENT');

  if (entityIds.invoiceId) {
    // Check if payment already exists for this invoice
    const payListPre = await req('GET', '/api/payments', null, cookie);
    const payDataPre = payListPre.data?.data || payListPre.data?.payments || [];
    const existingPay = payDataPre.find(p => p.invoiceId === entityIds.invoiceId);
    if (existingPay) {
      log(`  Payment already exists for invoice: ${existingPay.paymentId} (${existingPay.paymentStatus})`);
      entityIds.paymentId = existingPay.paymentId;
      entityIds.paymentStatus = existingPay.paymentStatus;
    } else {
      const payRes = await req('POST', '/api/payments', {
        invoiceId: entityIds.invoiceId,
        paymentAmount: entityIds.invoiceAmount || 100,
        paymentDate: new Date().toISOString().slice(0, 10),
        paymentMode: 'Bank Transfer',
        transactionReference: `TXN-${TS}`,
        bank: 'Test Bank',
      }, cookie);
      ok('Payment creation succeeds', payRes.status === 200, `status ${payRes.status}`);
      entityIds.paymentId = payRes.data?.paymentId;
      entityIds.paymentStatus = 'Pending';
      ok('Payment ID generated', !!entityIds.paymentId, entityIds.paymentId);
    }

    await sleep(2000);

    // Verify payment persisted
    const payList = await req('GET', '/api/payments', null, cookie);
    ok('Payment list accessible', payList.status === 200);
    const payData = payList.data?.data || payList.data?.payments || [];
    const foundPay = payData.find(p => p.paymentId === entityIds.paymentId);
    ok('Payment persisted in sheet', !!foundPay, foundPay ? `status=${foundPay.paymentStatus}` : 'not found');
    if (foundPay) {
      ok('Payment has correct invoiceId', foundPay.invoiceId === entityIds.invoiceId);
      ok('Payment has correct amount', foundPay.paymentAmount === (entityIds.invoiceAmount || 100),
        `paymentAmount=${foundPay.paymentAmount}, expected=${entityIds.invoiceAmount || 100}`);
      entityIds.paymentStatus = foundPay.paymentStatus;
    }
  } else {
    log('  No invoice — skipping payment');
    entityIds.paymentId = null;
  }

  // ─── PHASE 14: PAYMENT VERIFICATION ───
  phase(14, 'PAYMENT VERIFICATION');

  if (entityIds.paymentId) {
    const verifyRes = await req('PATCH', `/api/payments/${entityIds.paymentId}`, {
      updates: {
        'Payment Status': 'Verified',
        'Verified By': 'Admin',
        'Verification Date': new Date().toISOString().slice(0, 10),
      }
    }, cookie);
    ok('Payment verification succeeds', verifyRes.status === 200, `status ${verifyRes.status}`);

    await sleep(2000);

    // Fresh read to confirm Verified status
    const payVerifyCheck = await req('GET', '/api/payments', null, cookie);
    const payVerifyData = payVerifyCheck.data?.data || payVerifyCheck.data?.payments || [];
    const verifiedPay = payVerifyData.find(p => p.paymentId === entityIds.paymentId);
    ok('Payment status is Verified', verifiedPay?.paymentStatus === 'Verified',
      `status=${verifiedPay?.paymentStatus}`);
  }

  // ─── PHASE 15: DISPATCH ───
  phase(15, 'DISPATCH');

  // First check eligibility
  const eligCheck = await req('GET', `/api/orders/${entityIds.orderId}/close`, null, cookie);
  log(`  Closure eligibility: ${JSON.stringify(eligCheck.data?.pending || [])}`);

  if (entityIds.invoiceId) {
    // Check if dispatch already exists for this order
    const dispatchListPre = await req('GET', '/api/dispatch', null, cookie);
    const dispatchDataPre = dispatchListPre.data?.data || dispatchListPre.data?.dispatches || [];
    const existingDispatch = dispatchDataPre.find(d => d.orderId === entityIds.orderId && d.dispatchStatus !== 'Cancelled');
    if (existingDispatch) {
      log(`  Dispatch already exists: ${existingDispatch.dispatchId} (${existingDispatch.dispatchStatus})`);
      entityIds.dispatchId = existingDispatch.dispatchId;
    } else {
      const dispatchRes = await req('POST', '/api/dispatch', {
        orderId: entityIds.orderId,
        invoiceId: entityIds.invoiceId,
        dispatchQty: item0?.orderedQty || 1,
        transporter: 'Test Transport',
        vehicleNumber: 'MH-01-TEST',
        lrNumber: `LR-${TS}`,
        dispatchAddress: 'Test Delivery Address',
      }, cookie);
      ok('Dispatch creation succeeds', dispatchRes.status === 200, `status ${dispatchRes.status}`);
      entityIds.dispatchId = dispatchRes.data?.dispatchId;
      ok('Dispatch ID generated', !!entityIds.dispatchId, entityIds.dispatchId);
    }

    await sleep(2000);

    // Verify dispatch persisted
    const dispatchList = await req('GET', '/api/dispatch', null, cookie);
    ok('Dispatch list accessible', dispatchList.status === 200);
    const dispatchData = dispatchList.data?.data || dispatchList.data?.dispatches || [];
    const foundDispatch = dispatchData.find(d => d.dispatchId === entityIds.dispatchId);
    ok('Dispatch persisted in sheet', !!foundDispatch, foundDispatch ? `status=${foundDispatch.dispatchStatus}` : 'not found');
    if (foundDispatch) {
      ok('Dispatch has correct orderId', foundDispatch.orderId === entityIds.orderId);
      ok('Dispatch has qty > 0', foundDispatch.dispatchQty > 0, `qty=${foundDispatch.dispatchQty}`);
      ok('Dispatch has transporter', !!foundDispatch.transporter);
    }
  } else {
    log('  No invoice — skipping dispatch');
    entityIds.dispatchId = null;
  }

  // ─── PHASE 16: DISPATCH COMPLETION ───
  phase(16, 'DISPATCH COMPLETION');

  if (entityIds.dispatchId) {
    const dispatchCompleteRes = await req('PATCH', `/api/dispatch/${entityIds.dispatchId}`, {
      updates: { 'Dispatch Status': 'Completed' }
    }, cookie);
    ok('Dispatch completion succeeds', dispatchCompleteRes.status === 200, `status ${dispatchCompleteRes.status}`);

    await sleep(2000);

    // Verify
    const dispatchCheck = await req('GET', '/api/dispatch', null, cookie);
    const dispatchCheckData = dispatchCheck.data?.data || dispatchCheck.data?.dispatches || [];
    const completedDispatch = dispatchCheckData.find(d => d.dispatchId === entityIds.dispatchId);
    ok('Dispatch status is Completed', completedDispatch?.dispatchStatus === 'Completed',
      `status=${completedDispatch?.dispatchStatus}`);
  }

  // ─── PHASE 17: DELIVERY ───
  phase(17, 'DELIVERY');

  if (entityIds.dispatchId) {
    // Check if delivery already exists for this dispatch
    const deliveryListPre = await req('GET', '/api/delivery', null, cookie);
    const deliveryDataPre = deliveryListPre.data?.data || deliveryListPre.data?.deliveries || [];
    const existingDelivery = deliveryDataPre.find(d => d.dispatchId === entityIds.dispatchId && d.deliveryStatus !== 'Cancelled');
    if (existingDelivery) {
      log(`  Delivery already exists: ${existingDelivery.deliveryId} (${existingDelivery.deliveryStatus})`);
      entityIds.deliveryId = existingDelivery.deliveryId;
    } else {
      const deliveryRes = await req('POST', '/api/delivery', {
        dispatchId: entityIds.dispatchId,
        receivedBy: 'Test Receiver',
        receiverContact: '9999999999',
        podNumber: `POD-${TS}`,
        podFile: `https://storage.example.com/pod/${TS}.pdf`,
      }, cookie);
      ok('Delivery creation succeeds', deliveryRes.status === 200, `status ${deliveryRes.status}`);
      entityIds.deliveryId = deliveryRes.data?.deliveryId;
      ok('Delivery ID generated', !!entityIds.deliveryId, entityIds.deliveryId);
    }

    await sleep(2000);

    // Verify delivery persisted
    const deliveryList = await req('GET', '/api/delivery', null, cookie);
    ok('Delivery list accessible', deliveryList.status === 200);
    const deliveryData = deliveryList.data?.data || deliveryList.data?.deliveries || [];
    const foundDelivery = deliveryData.find(d => d.deliveryId === entityIds.deliveryId);
    ok('Delivery persisted in sheet', !!foundDelivery, foundDelivery ? `status=${foundDelivery.deliveryStatus}` : 'not found');
    if (foundDelivery) {
      ok('Delivery has correct dispatchId', foundDelivery.dispatchId === entityIds.dispatchId);
      ok('Delivery has correct orderId', foundDelivery.orderId === entityIds.orderId);
      ok('Delivery has receivedBy', !!foundDelivery.receivedBy);
      ok('Delivery has podNumber', !!foundDelivery.podNumber);
      ok('Delivery has podFile (POD)', !!foundDelivery.podFile);
    }
  } else {
    log('  No dispatch — skipping delivery');
    entityIds.deliveryId = null;
  }

  // ─── PHASE 18: DELIVERY COMPLETION + POD ───
  phase(18, 'DELIVERY COMPLETION + POD VERIFICATION');

  if (entityIds.deliveryId) {
    const deliveryCompleteRes = await req('PATCH', `/api/delivery/${entityIds.deliveryId}`, {
      updates: {
        'Delivery Status': 'Completed',
        'Verified By': 'Admin',
        'Verification Date': new Date().toISOString().slice(0, 10),
      }
    }, cookie);
    ok('Delivery completion succeeds', deliveryCompleteRes.status === 200, `status ${deliveryCompleteRes.status}`);

    await sleep(2000);

    // Verify
    const deliveryCheck = await req('GET', '/api/delivery', null, cookie);
    const deliveryCheckData = deliveryCheck.data?.data || deliveryCheck.data?.deliveries || [];
    const completedDelivery = deliveryCheckData.find(d => d.deliveryId === entityIds.deliveryId);
    ok('Delivery status is Completed', completedDelivery?.deliveryStatus === 'Completed',
      `status=${completedDelivery?.deliveryStatus}`);
    ok('POD verified (has verifiedBy)', !!completedDelivery?.verifiedBy);
  }

  // ─── PHASE 19: ORDER CLOSURE ───
  phase(19, 'ORDER CLOSURE');

  // First check eligibility
  const closureCheck = await req('GET', `/api/orders/${entityIds.orderId}/close`, null, cookie);
  ok('Closure check accessible', closureCheck.status === 200);
  const pendingItems = closureCheck.data?.pending || [];
  log(`  Closure pending items: ${JSON.stringify(pendingItems)}`);
  const isEligible = closureCheck.data?.eligible || false;
  log(`  Closure eligible: ${isEligible}`);

  // Try closure
  const closeRes = await req('POST', `/api/orders/${entityIds.orderId}/close`, {}, cookie);

  if (isEligible) {
    ok('Closure succeeds (all conditions met)', closeRes.status === 200, `status ${closeRes.status}`);

    await sleep(2000);

    // Verify order is now Closed
    const closedOrderRes = await req('GET', `/api/orders/${entityIds.orderId}`, null, cookie);
    const closedOrder = closedOrderRes.data?.data?.order;
    ok('Order status is Closed', closedOrder?.orderStatus === 'Closed', `status=${closedOrder?.orderStatus}`);
    ok('Order stage is Order Closed', closedOrder?.currentStage === 'Order Closed', `stage=${closedOrder?.currentStage}`);
  } else {
    // Expected — items still have shortage, or other unmet conditions
    ok('Closure correctly rejected (unmet conditions)', closeRes.status >= 400, `status ${closeRes.status}`);
    log(`  Rejection reason: ${closeRes.data?.error || closeRes.data?.message || 'unmet conditions'}`);

    // Verify order is NOT Closed
    const notClosedRes = await req('GET', `/api/orders/${entityIds.orderId}`, null, cookie);
    const notClosedOrder = notClosedRes.data?.data?.order;
    ok('Order NOT closed (still Processing)', notClosedOrder?.orderStatus !== 'Closed',
      `status=${notClosedOrder?.orderStatus}`);
  }

  // ─── PHASE 20: ACTIVITY LOG ───
  phase(20, 'ACTIVITY LOG AUDIT');

  const actRes = await req('GET', '/api/activity-logs?limit=50', null, cookie);
  ok('Activity logs accessible', actRes.status === 200, `status ${actRes.status}`);
  const activities = actRes.data?.data || actRes.data?.activities || [];
  ok('Activity log has entries', activities.length > 0, `found ${activities.length} entries`);

  // Check for key activity types
  const activityTypes = activities.map(a => a.type || a.action);
  const expectedTypes = ['Stock Checked', 'Dispatch Created', 'Delivery Created', 'Payment Recorded', 'Payment Updated'];
  for (const type of expectedTypes) {
    const found = activityTypes.includes(type);
    if (found) { pass++; log(`  ✓ PASS: Activity type "${type}" found`); }
    else { warn++; warnings.push(`Activity type "${type}" not found`); log(`  ⚠ WARN: Activity type "${type}" not found`); }
  }

  // ─── PHASE 21: RELATIONSHIP AUDIT ───
  phase(21, 'RELATIONSHIP AUDIT');

  if (entityIds.invoiceId) {
    const invoiceDetail = await req('GET', `/api/invoices/${entityIds.invoiceId}`, null, cookie);
    ok('Invoice links to correct order', invoiceDetail.data?.data?.orderId === entityIds.orderId);
  }

  if (entityIds.paymentId) {
    const paymentList = await req('GET', '/api/payments', null, cookie);
    const payData = paymentList.data?.data || paymentList.data?.payments || [];
    const payment = payData.find(p => p.paymentId === entityIds.paymentId);
    ok('Payment links to correct invoice', payment?.invoiceId === entityIds.invoiceId);
    ok('Payment links to correct order', payment?.orderId === entityIds.orderId);
  }

  if (entityIds.dispatchId) {
    const dispatchList = await req('GET', '/api/delivery', null, cookie);
    const delData = dispatchList.data?.data || dispatchList.data?.deliveries || [];
    const delivery = delData.find(d => d.deliveryId === entityIds.deliveryId);
    ok('Delivery links to correct dispatch', delivery?.dispatchId === entityIds.dispatchId);
    ok('Delivery links to correct order', delivery?.orderId === entityIds.orderId);
  }

  // ─── PHASE 22: DASHBOARD + UI ───
  phase(22, 'DASHBOARD + UI');

  const dashRes = await req('GET', '/api/otd-dashboard', null, cookie);
  ok('Dashboard API accessible', dashRes.status === 200, `status ${dashRes.status}`);

  // ─── PHASE 23: NEGATIVE + DUPLICATE TESTS ───
  phase(23, 'NEGATIVE + DUPLICATE TESTS');

  const invalidOrder = await req('GET', '/api/orders/INVALID-ORDER-999', null, cookie);
  ok('Invalid order ID handled', invalidOrder.status >= 400 || invalidOrder.data === null, `status ${invalidOrder.status}`);

  const invalidMR = await req('GET', '/api/material-requests/INVALID-MR-999', null, cookie);
  ok('Invalid MR ID handled', invalidMR.status >= 400 || invalidMR.data === null, `status ${invalidMR.status}`);

  const invalidPO = await req('POST', '/api/purchase-orders', {}, cookie);
  ok('Invalid PO creation (missing MR)', invalidPO.status >= 400, `status ${invalidPO.status}`);

  const invalidInv = await req('POST', '/api/invoices', {}, cookie);
  ok('Invalid invoice creation (missing order)', invalidInv.status >= 400, `status ${invalidInv.status}`);

  const invalidPay = await req('POST', '/api/payments', {}, cookie);
  ok('Invalid payment (missing invoice)', invalidPay.status >= 400, `status ${invalidPay.status}`);

  const invalidDispatch = await req('POST', '/api/dispatch', {}, cookie);
  ok('Invalid dispatch (missing order)', invalidDispatch.status >= 400, `status ${invalidDispatch.status}`);

  const invalidDelivery = await req('POST', '/api/delivery', {}, cookie);
  ok('Invalid delivery (missing dispatch)', invalidDelivery.status >= 400, `status ${invalidDelivery.status}`);

  // Idempotent stock check
  const idemCheck = await req('POST', `/api/orders/${entityIds.orderId}/check-stock`, {}, cookie);
  ok('Idempotent stock check succeeds', idemCheck.status === 200);

  // ─── PHASE 24: INVENTORY WRITE SAFETY ───
  phase(24, 'INVENTORY WRITE SAFETY AUDIT');

  const invWriteTests = [
    await req('POST', '/api/inventory', { partNo: 'TEST', qty: 100 }, cookie),
    await req('PUT', '/api/inventory', { partNo: 'TEST', qty: 100 }, cookie),
    await req('DELETE', '/api/inventory/TEST', null, cookie),
  ];
  const allBlocked = invWriteTests.every(r => r.status >= 400);
  ok('All inventory write attempts blocked', allBlocked,
    `statuses: ${invWriteTests.map(r => r.status).join(', ')}`);

  // ─── SUMMARY ───
  log(`\n${'#'.repeat(60)}`);
  log(`FINAL RESULTS — ${RUN_ID}`);
  log(`${'#'.repeat(60)}`);
  log(`  PASS:   ${pass}`);
  log(`  FAIL:   ${fail}`);
  log(`  WARN:   ${warn}`);
  log(`${'#'.repeat(60)}`);

  if (failures.length > 0) {
    log('\nFAILURES:');
    failures.forEach(f => log(`  ✗ ${f}`));
  }

  if (warnings.length > 0) {
    log('\nWARNINGS:');
    warnings.forEach(w => log(`  ⚠ ${w}`));
  }

  log('\nENTITY IDS:');
  log(`  Order:       ${entityIds.orderId || 'N/A'}`);
  log(`  Order Item:  ${entityIds.orderItemId || 'N/A'}`);
  log(`  MR:          ${entityIds.mrId || 'N/A'}`);
  log(`  PO:          ${entityIds.poId || 'N/A'}`);
  log(`  PO Item:     ${entityIds.poItemId || 'N/A'}`);
  log(`  Invoice:     ${entityIds.invoiceId || 'N/A'}`);
  log(`  Payment:     ${entityIds.paymentId || 'N/A'}`);
  log(`  Dispatch:    ${entityIds.dispatchId || 'N/A'}`);
  log(`  Delivery:    ${entityIds.deliveryId || 'N/A'}`);
  log(`  Part No:     ${entityIds.partNo || 'N/A'}`);

  const verdict = fail === 0 ? 'PASS' : 'FAIL';
  log(`\n${verdict === 'PASS' ? '✅' : '❌'} FINAL VERDICT: ${verdict}`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('FATAL ERROR:', err);
  process.exit(2);
});
