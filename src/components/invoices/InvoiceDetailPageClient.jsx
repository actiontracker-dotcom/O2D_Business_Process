'use client';

import Accounts from '@/components/accounts/Accounts';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, AlertCircle, FileText, CheckCircle2, DollarSign, Send, FileDown, CreditCard, XCircle, X, Plus, Trash2 } from 'lucide-react';
import { generateInvoicePdf } from '@/lib/pdf/generateInvoicePdf';
import { TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';
import { useAppShell } from '@/components/layout/AppShell';
import { useSession } from '@/hooks/useSession';
import { moduleCanAct, LIFECYCLE, normalizeLifecycle, isTerminal } from '@/lib/orders/orderLifecycle';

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
  const [showAddItemModal, setShowAddItemModal] = useState(false);
  const [batchDispatch, setBatchDispatch] = useState({});

  const [paymentForm, setPaymentForm] = useState({ paymentAmount: '', paymentMode: 'Bank Transfer', transactionReference: '', bank: '', remark: '' });
  const [newItemForm, setNewItemForm] = useState({ partNo: '', description: '', hsnCode: '', uom: 'Nos', quantity: 1, unitPrice: 0, gstRate: 18 });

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
          fetch(`/api/orders/${orderId}/timeline?fresh=1`).catch(() => null),
          fetch(`/api/orders/${orderId}?fresh=1`).catch(() => null),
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
  const sendBatchToDispatch = async () => {
    setActionLoading(true); setActionError('');
    try {
      const selected = items.filter(item => Number(batchDispatch[item.invoiceItemId] ?? item.quantity) > 0).map(item => ({ invoiceItemId: item.invoiceItemId, dispatchQty: Number(batchDispatch[item.invoiceItemId] ?? item.quantity) }));
      const res = await fetch('/api/dispatch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: invoice.orderId, invoiceId, operationId: crypto.randomUUID(), items: selected }) });
      const json = await res.json(); if (!res.ok) throw Error(json.error);
      router.push('/dispatch/' + json.dispatchId);
    } catch (err) { setActionError(err.message); }
    finally { setActionLoading(false); }
  };

  const openSendToPaymentModal = () => {
    setPaymentForm({
      paymentAmount: invoice?.totalInvoiceAmount || 0,
      paymentMode: 'Bank Transfer',
      transactionReference: '',
      bank: '',
      remark: '',
    });
    setShowSendToPaymentModal(true);
  };

  const handleDownloadPdf = () => {
    if (!invoice) return;
    generateInvoicePdf(invoice, orderData || { customerName: invoice.customerName, orderId: invoice.orderId }, items);
  };

  const canSendToPayment = moduleCanAct('sendToPayment', sessionUser);
  const orderLifecycle = normalizeLifecycle(invoice?.orderLifecycle || orderData?.orderStatus || '');
  const isInvoiceStage = orderLifecycle === LIFECYCLE.INVOICE || (invoice?.invoiceStatus && invoice.invoiceStatus.toLowerCase() !== 'sent' && !isTerminal(orderLifecycle));
  const isCancelled = orderLifecycle === LIFECYCLE.CANCELLED || invoice?.invoiceStatus?.toLowerCase() === 'cancelled';

  const handleSendToPaymentSubmit = async (e) => {
    e.preventDefault();
    if (!invoiceId) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const recAmt = Number(paymentForm.paymentAmount);
      const res = await fetch(`/api/invoices/${invoiceId}/send-to-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment: recAmt > 0 ? {
            paymentAmount: recAmt,
            paymentMode: paymentForm.paymentMode || 'Bank Transfer',
            transactionReference: paymentForm.transactionReference,
            bank: paymentForm.bank,
            remark: paymentForm.remark,
          } : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to send invoice to payment');

      setActionMessage('Invoice sent to Payment successfully!');
      setShowSendToPaymentModal(false);
      loadData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleAddItemSubmit = async (e) => {
    e.preventDefault();
    if (!invoiceId) return;
    if (!newItemForm.partNo.trim()) {
      setActionError('Part No is required');
      return;
    }
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          partNo: newItemForm.partNo.trim(),
          description: newItemForm.description,
          hsnCode: newItemForm.hsnCode,
          uom: newItemForm.uom || 'Nos',
          quantity: Number(newItemForm.quantity) || 1,
          unitPrice: Number(newItemForm.unitPrice) || 0,
          gstRate: Number(newItemForm.gstRate) || 0,
          source: 'Manual',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to add item to invoice');

      setActionMessage(`Item ${newItemForm.partNo} added to invoice successfully.`);
      setShowAddItemModal(false);
      setNewItemForm({ partNo: '', description: '', hsnCode: '', uom: 'Nos', quantity: 1, unitPrice: 0, gstRate: 18 });
      loadData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteItem = async (item) => {
    if (!window.confirm(`Are you sure you want to remove item ${item.partNo || item.invoiceItemId} from this invoice?`)) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/items/${item.invoiceItemId}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to remove item from invoice');

      setActionMessage(`Item ${item.partNo || item.invoiceItemId} removed from invoice.`);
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
              {loading ? (
                <div className="h-6 w-52 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              ) : (
                <>
                  <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                    Invoice: {invoice?.invoiceNumber || invoiceId}
                  </h1>
                  <span className="inline-flex rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-200 dark:bg-blue-950/60 dark:text-blue-400 dark:ring-blue-800">
                    {invoice?.invoiceStatus || 'Draft'}
                  </span>
                </>
              )}
            </div>
            {loading ? (
              <div className="mt-1 h-3.5 w-64 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Order ID: <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{invoice?.orderId || '—'}</span> ·
                Customer: <span className="font-medium text-slate-800 dark:text-slate-200">{invoice?.customerName || '—'}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!loading && invoice && canSendToPayment && isInvoiceStage && !isCancelled && !invoice.invoiceId?.startsWith('AI-') && (
            <button
              type="button"
              onClick={openSendToPaymentModal}
              disabled={actionLoading}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition-colors"
            >
              <CreditCard size={15} /> Send to Payment
            </button>
          )}

          {!loading && invoice && (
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

      {invoice?.invoiceId?.startsWith('AI-') && <Accounts invoiceOrder={invoice.orderId} onDispatched={loadData}/>}
      {invoice?.invoiceId?.startsWith('FI-') && <section className="rounded-xl border border-slate-200 p-4 text-sm dark:border-slate-700">
        <h2 className="font-semibold">Dispatch this invoice batch</h2>
        {items.map(item => <label key={item.invoiceItemId} className="mt-2 flex items-center gap-3">{item.partNo} · {item.quantity} {item.uom}<input aria-label={`Dispatch quantity ${item.invoiceItemId}`} className="w-24 rounded border p-1" type="number" min="0" max={item.quantity} step="any" value={batchDispatch[item.invoiceItemId] ?? item.quantity} onChange={event => setBatchDispatch(previous => ({ ...previous, [item.invoiceItemId]: event.target.value }))} /></label>)}
        <button type="button" disabled={actionLoading} onClick={sendBatchToDispatch} className="mt-3 rounded bg-blue-600 px-3 py-2 font-semibold text-white disabled:opacity-50">Confirm dispatch</button>
      </section>}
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
              <div className="p-4 border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Invoice Line Items ({items.length})</h2>
                {!isCancelled && !invoice.invoiceId?.startsWith('AI-') && (
                  <button
                    type="button"
                    onClick={() => setShowAddItemModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
                  >
                    <Plus size={14} /> Add Item
                  </button>
                )}
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
                  <tr>
                    <th className="px-4 py-2.5">Part No</th>
                    <th className="px-4 py-2.5">Description</th>
                    <th className="px-4 py-2.5 text-left">Qty</th>
                    <th className="px-4 py-2.5 text-left">Unit Price</th>
                    <th className="px-4 py-2.5 text-left">GST Rate</th>
                    <th className="px-4 py-2.5 text-left">Total</th>
                    {!isCancelled && !invoice.invoiceId?.startsWith('AI-') && <th className="px-4 py-2.5 text-left">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-slate-800 dark:text-slate-300">
                  {items.map((i) => (
                    <tr key={i.invoiceItemId || i.partNo}>
                      <td className="px-4 py-2.5 font-mono font-medium text-slate-900 dark:text-slate-100">{i.partNo}</td>
                      <td className="px-4 py-2.5">{i.description || '—'}</td>
                      <td className="px-4 py-2.5 text-left font-semibold">{i.quantity}</td>
                      <td className="px-4 py-2.5 text-left">{formatCurrency(i.unitPrice)}</td>
                      <td className="px-4 py-2.5 text-left">{i.gstRate || 0}%</td>
                      <td className="px-4 py-2.5 text-left font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(i.totalAmount)}</td>
                      {!isCancelled && !invoice.invoiceId?.startsWith('AI-') && (
                        <td className="px-4 py-2.5 text-left">
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(i)}
                            disabled={actionLoading}
                            className="p-1 rounded-md text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
                            title="Remove item from invoice"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      )}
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

      {/* MODAL 1: Send to Payment */}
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
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Amount Received Now (₹)
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  max={invoice.totalInvoiceAmount}
                  value={paymentForm.paymentAmount}
                  onChange={(e) => setPaymentForm((prev) => ({ ...prev, paymentAmount: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 font-semibold"
                />
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Enter amount received now (e.g. partial payment like ₹10,000). Remaining balance will be tracked in Pending Payments.
                </p>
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

      {/* MODAL 2: Add Item */}
      {showAddItemModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Add Item to Invoice</h3>
              <button type="button" onClick={() => setShowAddItemModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
            </div>
            <form onSubmit={handleAddItemSubmit} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Part No *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. SERVICE CHARGES or PART-001"
                  value={newItemForm.partNo}
                  onChange={(e) => setNewItemForm((prev) => ({ ...prev, partNo: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Description</label>
                <input
                  type="text"
                  placeholder="Item description"
                  value={newItemForm.description}
                  onChange={(e) => setNewItemForm((prev) => ({ ...prev, description: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">HSN Code</label>
                  <input
                    type="text"
                    placeholder="e.g. 9987"
                    value={newItemForm.hsnCode}
                    onChange={(e) => setNewItemForm((prev) => ({ ...prev, hsnCode: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">UOM</label>
                  <input
                    type="text"
                    placeholder="e.g. Nos / Pcs"
                    value={newItemForm.uom}
                    onChange={(e) => setNewItemForm((prev) => ({ ...prev, uom: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Quantity *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={newItemForm.quantity}
                    onChange={(e) => setNewItemForm((prev) => ({ ...prev, quantity: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Unit Price (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={newItemForm.unitPrice}
                    onChange={(e) => setNewItemForm((prev) => ({ ...prev, unitPrice: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">GST Rate (%)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={newItemForm.gstRate}
                    onChange={(e) => setNewItemForm((prev) => ({ ...prev, gstRate: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddItemModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-lg bg-blue-600 px-4 py-1.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {actionLoading ? 'Adding...' : 'Add Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
