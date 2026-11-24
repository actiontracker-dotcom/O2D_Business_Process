import { getRows } from '../googleSheets/googleSheetsService.js';
import { SHEET_NAMES } from '../googleSheets/sheetConfig.js';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '../googleSheets/sheetHelpers.js';
import { normalizeLifecycle } from '../orders/orderLifecycle.js';

/**
 * Normalizes GSTIN string (15 alphanumeric characters e.g. 22AAIFG4371J1ZF)
 */
function normalizeGstin(raw) {
  if (!raw) return '';
  const str = String(raw).trim().toUpperCase();
  const match = str.match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1})\b/);
  if (match) return match[1];
  const clean = str.replace(/[^A-Z0-9]/g, '');
  return clean.length === 15 ? clean : '';
}

function normalizeId(id) {
  if (!id) return '';
  return String(id).trim().toLowerCase();
}

function normalizeName(name) {
  if (!name) return '';
  return String(name).trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Centralized Financial Calculation Engine (Single Source of Truth)
 * Batch processes Customers, Orders, Invoices, and Payments to provide accurate, consistent
 * customer identification (GSTIN > Customer ID > Name) and financial outstanding calculations.
 */
export async function getFinancialSummaryEngine({ ordersRows, invoiceRows, paymentRows, customerRows } = {}) {
  const [customers, orders, invoices, payments] = await Promise.all([
    customerRows || getRows(SHEET_NAMES.CUSTOMERS).catch(() => []),
    ordersRows || getRows(SHEET_NAMES.ORDERS).catch(() => []),
    invoiceRows || getRows(SHEET_NAMES.INVOICES).catch(() => []),
    paymentRows || getRows(SHEET_NAMES.PAYMENTS).catch(() => []),
  ]);

  // 1. Build Customer Master Mappings for Identification Priority (GSTIN -> Customer ID -> Name)
  const gstinByCustId = new Map();
  const gstinByCustName = new Map();
  const custIdByCustName = new Map();

  for (const c of customers) {
    const cid = normalizeId(parseText(c['Customer ID']));
    const cname = normalizeName(parseText(c['Customer Name']));
    const gstin = normalizeGstin(parseText(c['GST NO']) || parseText(c['Full Address with GST']));

    if (cid && gstin) gstinByCustId.set(cid, gstin);
    if (cname && gstin) gstinByCustName.set(cname, gstin);
    if (cname && cid) custIdByCustName.set(cname, cid);
  }

  function resolveCustomerKey({ customerId, customerName, gstin } = {}) {
    // Priority 1: Direct GSTIN
    const directGstin = normalizeGstin(gstin);
    if (directGstin) return `gstin:${directGstin}`;

    // Priority 2: GSTIN mapped from Customer ID
    const cid = normalizeId(customerId);
    if (cid && gstinByCustId.has(cid)) return `gstin:${gstinByCustId.get(cid)}`;

    // Priority 3: GSTIN mapped from Customer Name
    const cname = normalizeName(customerName);
    if (cname && gstinByCustName.has(cname)) return `gstin:${gstinByCustName.get(cname)}`;

    // Priority 4: Direct Customer ID
    if (cid) return `id:${cid}`;

    // Priority 5: Customer ID mapped from Customer Name
    if (cname && custIdByCustName.has(cname)) return `id:${custIdByCustName.get(cname)}`;

    // Priority 6: Normalized Customer Name fallback
    if (cname) return `name:${cname}`;

    return 'unknown';
  }

  // 2. Map Order ID -> Order details
  const orderMap = new Map();
  for (const r of orders) {
    const oid = parseText(r['Order ID']);
    if (!oid) continue;
    const st = normalizeLifecycle(parseText(r['Order Status']));
    if (st === 'Cancelled') continue;

    const cid = parseText(r['Customer ID']);
    const cname = parseText(r['Customer Name']);
    const val = parseNumber(r['Total Order Amount']) || parseNumber(r['Order Value']) || 0;
    const date = normalizeExcelDate(r['Order Date']) || parseText(r['Order Date']) || '';

    const customerKey = resolveCustomerKey({ customerId: cid, customerName: cname });

    orderMap.set(oid, {
      orderId: oid,
      orderNumber: parseText(r['Order Number']) || oid,
      customerId: cid,
      customerName: cname,
      customerKey,
      orderStatus: st,
      orderValue: val,
      orderDate: date,
    });
  }

  // 3. Map Invoice ID -> Invoice details & Order ID -> Active Invoices list
  const invoiceMap = new Map();
  const orderToInvoicesMap = new Map();

  for (const inv of invoices) {
    const invId = parseText(inv['Invoice ID']);
    const oid = parseText(inv['Order ID']);
    const invStatus = parseText(inv['Invoice Status']).toLowerCase();

    if (!invId || invStatus === 'cancelled') continue;

    const cid = parseText(inv['Customer ID']);
    const gstin = parseText(inv['GST No']);
    const invNo = parseText(inv['Invoice Number']) || invId;
    const invAmt = parseNumberOrZero(inv['Total Invoice Amount']);
    const invDate = normalizeExcelDate(inv['Invoice Date']) || parseText(inv['Invoice Date']) || '';

    const invObj = {
      invoiceId: invId,
      invoiceNumber: invNo,
      orderId: oid,
      customerId: cid,
      gstin,
      totalInvoiceAmount: invAmt,
      invoiceDate: invDate,
      invoiceStatus: parseText(inv['Invoice Status']) || 'Draft',
    };

    invoiceMap.set(invId, invObj);

    if (oid) {
      if (!orderToInvoicesMap.has(oid)) {
        orderToInvoicesMap.set(oid, []);
      }
      orderToInvoicesMap.get(oid).push(invObj);
    }
  }

  // 4. Process Payments
  const invoicePaymentsMap = new Map();
  const orderPaymentsMap = new Map();

  for (const p of payments) {
    const pid = parseText(p['Payment ID']);
    const invId = parseText(p['Invoice ID']);
    const oid = parseText(p['Order ID']) || (invId ? invoiceMap.get(invId)?.orderId : '');
    const pAmt = parseNumberOrZero(p['Payment Amount']);
    const pStatus = parseText(p['Payment Status']).trim().toLowerCase();

    const isCancelled = pStatus === 'cancelled' || pStatus === 'rejected' || pStatus === 'failed';

    if (isCancelled) continue;

    const isVerified = pStatus === 'verified' || pStatus === 'cleared' || pStatus === 'paid' || pStatus === 'success' || pStatus === 'completed';

    // Active (non-cancelled) payment
    const paymentRecord = {
      paymentId: pid,
      invoiceId: invId,
      orderId: oid,
      paymentAmount: pAmt,
      paymentStatus: parseText(p['Payment Status']) || 'Pending',
      isVerified,
      paymentDate: normalizeExcelDate(p['Payment Date']) || parseText(p['Payment Date']) || '',
    };

    if (invId) {
      if (!invoicePaymentsMap.has(invId)) {
        invoicePaymentsMap.set(invId, { verifiedPaid: 0, totalRecorded: 0, payments: [] });
      }
      const item = invoicePaymentsMap.get(invId);
      item.totalRecorded += pAmt;
      if (isVerified) {
        item.verifiedPaid += pAmt;
      }
      item.payments.push(paymentRecord);
    }

    if (oid) {
      if (!orderPaymentsMap.has(oid)) {
        orderPaymentsMap.set(oid, { verifiedPaid: 0, totalRecorded: 0 });
      }
      const item = orderPaymentsMap.get(oid);
      item.totalRecorded += pAmt;
      if (isVerified) {
        item.verifiedPaid += pAmt;
      }
    }
  }

  // Helper: Format status and outstanding
  function getFinancialStatus(totalAmount, verifiedPaid) {
    const outstanding = Math.max(0, Math.round((totalAmount - verifiedPaid) * 100) / 100);
    if (totalAmount > 0 && outstanding < 0.01) {
      return {
        status: 'PAID',
        label: 'Fully Paid',
        totalAmount,
        verifiedPaid,
        outstandingAmount: 0,
        badgeClass: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400',
      };
    }
    if (verifiedPaid > 0) {
      return {
        status: 'PARTIAL',
        label: `₹${outstanding.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Pending`,
        totalAmount,
        verifiedPaid,
        outstandingAmount: outstanding,
        badgeClass: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-400',
      };
    }
    return {
      status: 'UNPAID',
      label: `₹${outstanding.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Unpaid`,
      totalAmount,
      verifiedPaid: 0,
      outstandingAmount: outstanding,
      badgeClass: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-400',
    };
  }

  // 5. Build Customer-wise Consolidated Financial Ledgers
  const customerOrdersMap = new Map(); // key = customerKey -> list of order financial summaries

  for (const [oid, order] of orderMap.entries()) {
    const activeInvoices = orderToInvoicesMap.get(oid) || [];
    let totalBilled = 0;
    let totalVerifiedPaid = 0;
    let primaryInvoiceId = '';
    let primaryInvoiceNumber = '';

    if (activeInvoices.length > 0) {
      primaryInvoiceId = activeInvoices[0].invoiceId;
      primaryInvoiceNumber = activeInvoices[0].invoiceNumber;
      for (const inv of activeInvoices) {
        const invPay = invoicePaymentsMap.get(inv.invoiceId);
        totalBilled += inv.totalInvoiceAmount;
        totalVerifiedPaid += invPay ? invPay.verifiedPaid : 0;
      }
    } else {
      const postInvoiceStages = ['invoice', 'payment', 'dispatch', 'delivery', 'delivered', 'closed'];
      if (postInvoiceStages.includes(order.orderStatus.toLowerCase())) {
        totalBilled = order.orderValue;
        const ordPay = orderPaymentsMap.get(oid);
        totalVerifiedPaid = ordPay ? ordPay.verifiedPaid : 0;
      } else {
        // Pre-invoice stage (Processing, Material Required, Material Available, Won):
        // Unbilled orders generate 0 receivable dues until an invoice is issued.
        totalBilled = 0;
        totalVerifiedPaid = 0;
      }
    }

    const orderFinancials = getFinancialStatus(totalBilled, totalVerifiedPaid);
    const orderSummary = {
      orderId: oid,
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      customerName: order.customerName,
      customerKey: order.customerKey,
      orderStatus: order.orderStatus,
      orderDate: order.orderDate,
      invoiceId: primaryInvoiceId,
      invoiceNumber: primaryInvoiceNumber,
      ...orderFinancials,
    };

    const key = order.customerKey;
    if (!customerOrdersMap.has(key)) {
      customerOrdersMap.set(key, []);
    }
    const list = customerOrdersMap.get(key);
    if (!list.some((o) => o.orderId === oid)) {
      list.push(orderSummary);
    }
  }

  return {
    resolveCustomerKey,

    getOrderFinancialSummary(orderId) {
      if (!orderId) return getFinancialStatus(0, 0);
      for (const list of customerOrdersMap.values()) {
        const found = list.find((o) => o.orderId === orderId);
        if (found) return found;
      }
      const ord = orderMap.get(orderId);
      return getFinancialStatus(0, 0);
    },

    getInvoiceFinancialSummary(invoiceId) {
      if (!invoiceId) return getFinancialStatus(0, 0);
      const inv = invoiceMap.get(invoiceId);
      if (!inv) return getFinancialStatus(0, 0);
      const invPay = invoicePaymentsMap.get(invoiceId);
      const verifiedPaid = invPay ? invPay.verifiedPaid : 0;
      const totalRecorded = invPay ? invPay.totalRecorded : 0;
      const baseSummary = getFinancialStatus(inv.totalInvoiceAmount || 0, verifiedPaid);
      return {
        ...baseSummary,
        invoiceId: inv.invoiceId,
        invoiceNumber: inv.invoiceNumber,
        orderId: inv.orderId,
        totalRecordedPaid: totalRecorded,
        hasUnverifiedPayments: totalRecorded > verifiedPaid,
        unverifiedAmount: Math.max(0, totalRecorded - verifiedPaid),
        payments: invPay ? invPay.payments : [],
      };
    },

    getCustomerOutstandingSummary(currentOrderId, customerId, customerName, gstin) {
      const targetKey = resolveCustomerKey({ customerId, customerName, gstin });
      const customerOrders = customerOrdersMap.get(targetKey) || [];

      if (customerOrders.length === 0) {
        return {
          status: 'NEW_CUSTOMER',
          label: 'Payment Clear',
          previousOutstanding: 0,
          totalOutstanding: 0,
          currentOrderOutstanding: 0,
          totalCustomerOutstanding: 0,
          unpaidCount: 0,
          previousOrdersCount: 0,
          orders: [],
          customerKey: targetKey,
        };
      }

      const currentOrder = customerOrders.find((o) => o.orderId === currentOrderId);
      const previousOrders = customerOrders.filter((o) => o.orderId !== currentOrderId);

      const currentOrderOutstanding = currentOrder ? currentOrder.outstandingAmount : 0;
      const unpaidPrevious = previousOrders.filter((o) => o.outstandingAmount > 0.01);
      const previousOutstanding = Math.round(
        unpaidPrevious.reduce((sum, o) => sum + o.outstandingAmount, 0) * 100
      ) / 100;

      const totalCustomerOutstanding = Math.round((previousOutstanding + currentOrderOutstanding) * 100) / 100;

      let status = 'PAYMENT_CLEAR';
      if (previousOutstanding > 0.01) {
        status = 'PENDING';
      }

      return {
        status,
        label: previousOutstanding > 0.01
          ? `₹${previousOutstanding.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} Pending`
          : 'Payment Clear',
        previousOutstanding,
        totalOutstanding: previousOutstanding, // backward compatibility
        currentOrderOutstanding,
        totalCustomerOutstanding,
        unpaidCount: unpaidPrevious.length,
        previousOrdersCount: previousOrders.length,
        orders: unpaidPrevious,
        customerKey: targetKey,
      };
    },
  };
}
