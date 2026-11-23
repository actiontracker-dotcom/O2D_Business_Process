import { getRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { normalizeLifecycle } from '@/lib/orders/orderLifecycle';

/**
 * Centralized Financial Calculation Engine (Single Source of Truth)
 * Batch processes Orders, Invoices, and Payments to provide accurate, consistent
 * financial outstanding, payment breakdown, and customer totals across all system routes.
 */
export async function getFinancialSummaryEngine({ ordersRows, invoiceRows, paymentRows } = {}) {
  const [orders, invoices, payments] = await Promise.all([
    ordersRows || getRows(SHEET_NAMES.ORDERS).catch(() => []),
    invoiceRows || getRows(SHEET_NAMES.INVOICES).catch(() => []),
    paymentRows || getRows(SHEET_NAMES.PAYMENTS).catch(() => []),
  ]);

  // 1. Map Order ID -> Order details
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

    orderMap.set(oid, {
      orderId: oid,
      customerId: cid,
      customerName: cname,
      orderStatus: st,
      orderValue: val,
      orderDate: date,
    });
  }

  // 2. Map Invoice ID -> Invoice details & Order ID -> Active Invoices list
  const invoiceMap = new Map();
  const orderToInvoicesMap = new Map();

  for (const inv of invoices) {
    const invId = parseText(inv['Invoice ID']);
    const oid = parseText(inv['Order ID']);
    const invStatus = parseText(inv['Invoice Status']).toLowerCase();

    if (!invId || invStatus === 'cancelled') continue;

    const cid = parseText(inv['Customer ID']);
    const invNo = parseText(inv['Invoice Number']) || invId;
    const invAmt = parseNumberOrZero(inv['Total Invoice Amount']);
    const invDate = normalizeExcelDate(inv['Invoice Date']) || parseText(inv['Invoice Date']) || '';

    const invObj = {
      invoiceId: invId,
      invoiceNumber: invNo,
      orderId: oid,
      customerId: cid,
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

  // 3. Process Payments
  const invoicePaymentsMap = new Map();
  const orderPaymentsMap = new Map();

  for (const p of payments) {
    const pid = parseText(p['Payment ID']);
    const invId = parseText(p['Invoice ID']);
    const oid = parseText(p['Order ID']) || (invId ? invoiceMap.get(invId)?.orderId : '');
    const pAmt = parseNumberOrZero(p['Payment Amount']);
    const pStatus = parseText(p['Payment Status']).trim().toLowerCase();

    const isVerified = pStatus === 'verified' || pStatus === 'cleared' || pStatus === 'paid';
    const isCancelled = pStatus === 'cancelled' || pStatus === 'rejected';

    if (isCancelled) continue;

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
      if (isVerified) item.verifiedPaid += pAmt;
      item.payments.push(paymentRecord);
    }

    if (oid) {
      if (!orderPaymentsMap.has(oid)) {
        orderPaymentsMap.set(oid, { verifiedPaid: 0, totalRecorded: 0 });
      }
      const item = orderPaymentsMap.get(oid);
      item.totalRecorded += pAmt;
      if (isVerified) item.verifiedPaid += pAmt;
    }
  }

  // 4. Calculate Financial Summaries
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

  // 5. Customer Matching and Customer Total Outstanding Calculation
  function getCustomerKeys(cid, cname) {
    const keys = [];
    const cleanId = String(cid || '').trim().toLowerCase();
    if (cleanId) keys.push(`id:${cleanId}`);
    const cleanName = String(cname || '').trim().toLowerCase();
    if (cleanName) keys.push(`name:${cleanName}`);
    return keys;
  }

  const customerOrdersMap = new Map();

  for (const [oid, order] of orderMap.entries()) {
    const ckeys = getCustomerKeys(order.customerId, order.customerName);
    if (ckeys.length === 0) continue;

    const activeInvoices = orderToInvoicesMap.get(oid) || [];
    let totalBilled = 0;
    let totalVerifiedPaid = 0;

    if (activeInvoices.length > 0) {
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
        totalBilled = 0;
        totalVerifiedPaid = 0;
      }
    }

    const orderFinancials = getFinancialStatus(totalBilled > 0 ? totalBilled : order.orderValue, totalVerifiedPaid);
    const orderSummary = {
      orderId: oid,
      customerId: order.customerId,
      customerName: order.customerName,
      orderStatus: order.orderStatus,
      orderDate: order.orderDate,
      ...orderFinancials,
    };

    for (const key of ckeys) {
      if (!customerOrdersMap.has(key)) {
        customerOrdersMap.set(key, []);
      }
      const list = customerOrdersMap.get(key);
      if (!list.some((o) => o.orderId === oid)) {
        list.push(orderSummary);
      }
    }
  }

  return {
    getOrderFinancialSummary(orderId) {
      if (!orderId) return getFinancialStatus(0, 0);
      for (const list of customerOrdersMap.values()) {
        const found = list.find((o) => o.orderId === orderId);
        if (found) return found;
      }
      const ord = orderMap.get(orderId);
      return getFinancialStatus(ord?.orderValue || 0, 0);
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

    getCustomerOutstandingSummary(currentOrderId, customerId, customerName) {
      const ckeys = getCustomerKeys(customerId, customerName);
      let customerOrders = [];

      for (const key of ckeys) {
        if (customerOrdersMap.has(key)) {
          customerOrders = customerOrdersMap.get(key);
          break;
        }
      }

      if (customerOrders.length === 0) {
        return {
          status: 'NEW_CUSTOMER',
          label: 'New Customer',
          previousOutstanding: 0,
          currentOrderOutstanding: 0,
          totalCustomerOutstanding: 0,
          unpaidCount: 0,
          previousOrdersCount: 0,
          orders: [],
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
      if (previousOrders.length === 0) {
        status = 'NEW_CUSTOMER';
      } else if (previousOutstanding > 0.01) {
        status = 'PENDING';
      }

      return {
        status,
        label: previousOutstanding > 0.01 ? `₹${previousOutstanding.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Pending` : 'Payment Clear',
        previousOutstanding,
        currentOrderOutstanding,
        totalCustomerOutstanding,
        unpaidCount: unpaidPrevious.length,
        previousOrdersCount: previousOrders.length,
        orders: unpaidPrevious,
      };
    },
  };
}
