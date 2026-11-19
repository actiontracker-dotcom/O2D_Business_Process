'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, AlertCircle, FileText, CheckCircle2, DollarSign, Send, FileDown, CreditCard, XCircle, X } from 'lucide-react';
import { generateInvoicePdf } from '@/lib/pdf/generateInvoicePdf';
import { TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';
import { useAppShell } from '@/components/layout/AppShell';
import { useSession } from '@/hooks/useSession';
import { moduleCanAct, LIFECYCLE, normalizeLifecycle } from '@/lib/orders/orderLifecycle';

export default function InvoiceDetailPageClient({ invoiceId, titlePrefix = 'Invoice Details' }) {
  const router = useRouter();
  const sessionUser = useSession();
  const { setTitle } = useAppShell();
  const [invoiceDetail, setInvoiceDetail] = useState(null);
  const [orderData, setOrderData] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Workflow actions state
  const [actionLoading, setActionLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [showSendToPaymentModal, setShowSendToPaymentModal] = useState(false);
  const [paymentForm, setPaymentForm] = useState({ paymentMode: 'Bank Transfer', transactionReference: '', bank: '', remark: '' });

  const customerName = invoiceDetail?.invoice?.customerName || orderData?.customerName;

  useEffect(() => {
    if (customerName) {
      setTitle(`${titlePrefix}: ${customerName}`);
    }
  }, [customerName, titlePrefix, setTitle]);

  const loadData = useCallback(async () => {
    if (!invoiceId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Invoice details');

      setInvoiceDetail(json.data);

      const orderId = json.data?.orderId || json.data?.invoice?.orderId;
      if (orderId) {
        const [timelineRes, orderRes] = await Promise.all([
          fetch(`/api/orders/${orderId}/timeline`).catch(() => null),
          fetch(`/api/orders/${orderId}`).catch(() => null),
        ]);
        if (timelineRes && timelineRes.ok) {
          const tJson = await timelineRes.json();
          setTimeline(tJson.data);
        }
        if (orderRes && orderRes.ok) {
          const oJson = await orderRes.json();
          setOrderData(oJson.data?.order || null);
        }
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [invoiceId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleBack = () => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/invoices');
    }
  };

  const invoice = invoiceDetail?.invoice || invoiceDetail;
  const items = invoiceDetail?.items || [];

  const handleDownloadPdf = () => {
    if (!invoice) return;
    generateInvoicePdf(invoice, orderData || { customerName: invoice.customerName, orderId: invoice.orderId }, items);
  };

  const canSendToPayment = moduleCanAct('sendToPayment', sessionUser);
  const orderLifecycle = normalizeLifecycle(invoice?.orderLifecycle || orderData?.orderStatus || '');
  const isInvoiceStage = orderLifecycle === LIFECYCLE.INVOICE || (invoice?.invoiceStatus && invoice.invoiceStatus.toLowerCase() !== 'sent' && orderLifecycle !== LIFECYCLE.CANCELLED);
  const isCancelled = orderLifecycle === LIFECYCLE.CANCELLED || invoice?.invoiceStatus?.toLowerCase() === 'cancelled';

  const handleSendToPaymentSubmit = async (e) => {
    e.preventDefault();
    if (!invoiceId) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/send-to-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment: paymentForm.paymentMode ? {
            paymentAmount: invoice?.totalInvoiceAmount || 0,
            paymentMode: paymentForm.paymentMode,
            transactionReference: paymentForm.transactionReference,
            bank: paymentForm.bank,
            remark: paymentForm.remark,
          } : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to send invoice to payment');

      setActionMessage('Invoice sent to Payment successfully! Created pending Payment record.');
      setShowSendToPaymentModal(false);
      loadData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header & Back Button */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 transition-colors dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ArrowLeft size={16} /> Back to Invoices
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                Invoice: {invoice?.invoiceNumber || invoiceId}
              </h1>
              <span className="inline-flex rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-200 dark:bg-blue-950/60 dark:text-blue-400 dark:ring-blue-800">
                {invoice?.invoiceStatus || 'Draft'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Order ID: <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{invoice?.orderId || '—'}</span> ·
              Customer: <span className="font-medium text-slate-800 dark:text-slate-200">{invoice?.customerName || '—'}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {invoice && canSendToPayment && isInvoiceStage && !isCancelled && (
            <button
              type="button"
              onClick={() => setShowSendToPaymentModal(true)}
              disabled={actionLoading}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition-colors"
            >
              <CreditCard size={15} /> Send to Payment
            </button>
          )}

          {invoice && (
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
            >
              <FileDown size={15} /> Download Invoice PDF
            </button>
          )}
        </div>
      </div>

      {/* Action Messages */}
      {actionMessage && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs font-medium text-emerald-800 flex items-center justify-between dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-300">
          <span>{actionMessage}</span>
          <button type="button" onClick={() => setActionMessage('')}><XCircle size={14} /></button>
        </div>
      )}
      {actionError && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs font-medium text-rose-800 flex items-center justify-between dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-300">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError('')}><XCircle size={14} /></button>
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
          <AlertCircle size={24} className="mx-auto mb-2 text-rose-600 dark:text-rose-400" />
          <p className="font-semibold">{error}</p>
          <button type="button" onClick={loadData} className="mt-3 rounded-lg bg-white border border-rose-200 px-4 py-1.5 text-xs font-medium text-rose-700 shadow-sm dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200">
            Retry
          </button>
        </div>
      ) : invoice ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Overview Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Invoice Summary</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Invoice Number: <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{invoice.invoiceNumber || invoiceId}</span></p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Basic Amount</p>
                  <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{formatCurrency(invoice.basicAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">GST Amount</p>
                  <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{formatCurrency(invoice.gstAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Total Invoice Amount</p>
                  <p className="text-sm font-bold text-blue-700 dark:text-blue-400">{formatCurrency(invoice.totalInvoiceAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Invoice Date</p>
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{formatDisplayDate(invoice.invoiceDate) || '—'}</p>
                </div>
              </div>
            </div>

            {/* Address & Terms */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">Billing & Shipping Address</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs">
                <div>
                  <p className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Billing Address</p>
                  <p className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2.5 border border-slate-100 dark:border-slate-800">{invoice.billingAddress || '—'}</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Shipping Address</p>
                  <p className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2.5 border border-slate-100 dark:border-slate-800">{invoice.shippingAddress || '—'}</p>
                </div>
              </div>
            </div>

            {/* Invoice Items Table */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
              <div className="p-4 border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Invoice Line Items ({items.length})</h2>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
                  <tr>
                    <th className="px-4 py-2.5">Part No</th>
                    <th className="px-4 py-2.5">Description</th>
                    <th className="px-4 py-2.5 text-right">Qty</th>
                    <th className="px-4 py-2.5 text-right">Unit Price</th>
                    <th className="px-4 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-slate-800 dark:text-slate-300">
                  {items.map((i) => (
                    <tr key={i.invoiceItemId || i.partNo}>
                      <td className="px-4 py-2.5 font-mono font-medium text-slate-900 dark:text-slate-100">{i.partNo}</td>
                      <td className="px-4 py-2.5">{i.description || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-semibold">{i.quantity}</td>
                      <td className="px-4 py-2.5 text-right">{formatCurrency(i.unitPrice)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(i.totalAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Timeline Column */}
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">Order History Timeline</h2>
              <TrackerTimeline timeline={timeline} layout="vertical" />
            </div>
          </div>
        </div>
      ) : null}

      {/* MODAL: Send to Payment */}
      {showSendToPaymentModal && invoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Send Invoice to Payment</h3>
              <button type="button" onClick={() => setShowSendToPaymentModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
            </div>
            <form onSubmit={handleSendToPaymentSubmit} className="space-y-4 text-xs">
              <div className="bg-blue-50/70 p-3 rounded-lg border border-blue-100 dark:bg-slate-800 dark:border-slate-700 space-y-1">
                <p className="font-semibold text-blue-900 dark:text-blue-300">Invoice: {invoice.invoiceNumber || invoiceId}</p>
                <p className="text-slate-600 dark:text-slate-400">Total Invoice Amount: <b className="text-slate-900 dark:text-slate-100">{formatCurrency(invoice.totalInvoiceAmount)}</b></p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Payment Mode</label>
                <select
                  value={paymentForm.paymentMode}
                  onChange={(e) => setPaymentForm((prev) => ({ ...prev, paymentMode: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                >
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Online">Online</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transaction Reference / Cheque No</label>
                <input
                  type="text"
                  placeholder="e.g. TXN12345678"
                  value={paymentForm.transactionReference}
                  onChange={(e) => setPaymentForm((prev) => ({ ...prev, transactionReference: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Bank Name</label>
                <input
                  type="text"
                  placeholder="e.g. HDFC Bank"
                  value={paymentForm.bank}
                  onChange={(e) => setPaymentForm((prev) => ({ ...prev, bank: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Remark</label>
                <input
                  type="text"
                  placeholder="Optional remark"
                  value={paymentForm.remark}
                  onChange={(e) => setPaymentForm((prev) => ({ ...prev, remark: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowSendToPaymentModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {actionLoading ? 'Submitting...' : 'Confirm Send to Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
