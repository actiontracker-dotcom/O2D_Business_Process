'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, AlertCircle, CreditCard, CheckCircle2, DollarSign, Building, XCircle, X } from 'lucide-react';
import { TableSkeleton } from '@/components/ui/States';
import { formatCurrency } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';
import { useAppShell } from '@/components/layout/AppShell';
import { useSession } from '@/hooks/useSession';
import { moduleCanAct } from '@/lib/orders/orderLifecycle';

export default function PaymentDetailPageClient({ paymentId, titlePrefix = 'Payment Details' }) {
  const router = useRouter();
  const sessionUser = useSession();
  const { setTitle } = useAppShell();
  const [paymentDetail, setPaymentDetail] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Actions state
  const [actionLoading, setActionLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [showVerifyPaymentModal, setShowVerifyPaymentModal] = useState(false);
  const [verifyPaymentForm, setVerifyPaymentForm] = useState({ paymentMode: '', transactionReference: '', bank: '', remark: '' });

  const customerName = paymentDetail?.customerName || paymentDetail?.payment?.customerName;

  useEffect(() => {
    if (customerName) {
      setTitle(`${titlePrefix}: ${customerName}`);
    }
  }, [customerName, titlePrefix, setTitle]);

  const loadData = useCallback(async () => {
    if (!paymentId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/payments/${paymentId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Payment details');

      setPaymentDetail(json.data);

      const orderId = json.data?.orderId;
      if (orderId) {
        const timelineRes = await fetch(`/api/orders/${orderId}/timeline`).catch(() => null);
        if (timelineRes && timelineRes.ok) {
          const tJson = await timelineRes.json();
          setTimeline(tJson.data);
        }
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [paymentId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleBack = () => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/payments');
    }
  };

  const payment = paymentDetail;
  const items = paymentDetail?.items || [];
  const canVerifyPayment = moduleCanAct('verifyPayment', sessionUser);
  const isVerified = payment?.paymentStatus?.toLowerCase() === 'verified';

  const openVerifyPaymentModal = () => {
    setVerifyPaymentForm({
      paymentMode: payment?.paymentMode || 'Bank Transfer',
      transactionReference: payment?.transactionReference || '',
      bank: payment?.bank || '',
      remark: payment?.remark || '',
    });
    setShowVerifyPaymentModal(true);
  };

  const handleVerifyPaymentSubmit = async (e) => {
    e.preventDefault();
    if (!paymentId) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/payments/${paymentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: {
            'Payment Status': 'Verified',
            'Payment Mode': verifyPaymentForm.paymentMode || payment?.paymentMode || '',
            'Transaction Reference': verifyPaymentForm.transactionReference || payment?.transactionReference || '',
            'Bank': verifyPaymentForm.bank || payment?.bank || '',
            'Verified By': sessionUser?.user?.fullName || sessionUser?.user?.username || 'Admin',
            'Remark': verifyPaymentForm.remark || payment?.remark || '',
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to verify payment');
      setActionMessage(`Payment ${paymentId} verified successfully. Order moved to Dispatch.`);
      setShowVerifyPaymentModal(false);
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
            <ArrowLeft size={16} /> Back to Payments
          </button>
          <div>
            <div className="flex items-center gap-2">
              {loading ? (
                <div className="h-6 w-48 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              ) : (
                <>
                  <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Payment: {paymentId}</h1>
                  <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', isVerified ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400' : 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400')}>
                    {payment?.paymentStatus || 'Pending'}
                  </span>
                </>
              )}
            </div>
            {loading ? (
              <div className="mt-1 h-3.5 w-60 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Invoice ID: <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{payment?.invoiceId || '—'}</span> ·
                Order ID: <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{payment?.orderId || '—'}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {payment && canVerifyPayment && !isVerified && (
            <button
              type="button"
              onClick={openVerifyPaymentModal}
              disabled={actionLoading}
              className="flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-cyan-700 disabled:opacity-50 transition-colors"
            >
              <CheckCircle2 size={15} /> Verify Payment & Move to Dispatch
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
        <TableSkeleton rows={4} cols={5} />
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
          <AlertCircle size={24} className="mx-auto mb-2 text-rose-600 dark:text-rose-400" />
          <p className="font-semibold">{error}</p>
          <button type="button" onClick={loadData} className="mt-3 rounded-lg bg-white border border-rose-200 px-4 py-1.5 text-xs font-medium text-rose-700 shadow-sm dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200">
            Retry
          </button>
        </div>
      ) : payment ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Payment Details Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">Payment Details</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-xs">
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Payment Amount</p>
                  <p className="text-base font-bold text-emerald-700 dark:text-emerald-400">{formatCurrency(payment.paymentAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Invoice Amount</p>
                  <p className="text-base font-bold text-slate-900 dark:text-slate-100">{formatCurrency(payment.invoiceAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Payment Mode</p>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">{payment.paymentMode || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Transaction Reference</p>
                  <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">{payment.transactionReference || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Bank Name</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{payment.bank || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Payment Date</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{formatDisplayDate(payment.paymentDate) || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Verified By</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{payment.verifiedBy || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Verification Date</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{formatDisplayDate(payment.verificationDate) || '—'}</p>
                </div>
              </div>
            </div>

            {/* Financial Outstanding Card */}
            {payment.financialSummary && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <DollarSign className="w-4 h-4 text-cyan-600" />
                    Invoice Financial &amp; Outstanding Balance
                  </h2>
                  <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', payment.financialSummary.badgeClass)}>
                    {payment.financialSummary.label}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div className="bg-slate-50 p-3 rounded-lg border border-slate-100 dark:bg-slate-800/50 dark:border-slate-800">
                    <p className="text-slate-500 dark:text-slate-400">Total Invoice Amount</p>
                    <p className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">
                      {formatCurrency(payment.financialSummary.totalAmount || payment.invoiceAmount)}
                    </p>
                  </div>
                  <div className="bg-emerald-50/70 p-3 rounded-lg border border-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-900">
                    <p className="text-emerald-700 dark:text-emerald-400 font-medium">Verified Payment Received</p>
                    <p className="text-lg font-bold text-emerald-800 dark:text-emerald-300 mt-1">
                      {formatCurrency(payment.financialSummary.verifiedPaid)}
                    </p>
                  </div>
                  <div className="bg-rose-50/70 p-3 rounded-lg border border-rose-100 dark:bg-rose-950/40 dark:border-rose-900">
                    <p className="text-rose-700 dark:text-rose-400 font-medium">Outstanding Amount Due</p>
                    <p className="text-lg font-bold text-rose-800 dark:text-rose-300 mt-1">
                      {formatCurrency(payment.financialSummary.outstandingAmount)}
                    </p>
                  </div>
                </div>
                {payment.financialSummary.hasUnverifiedPayments && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900 flex items-center justify-between dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-300">
                    <span className="flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Notice: An unverified payment of <strong>{formatCurrency(payment.financialSummary.unverifiedAmount)}</strong> is currently pending verification.</span>
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Order Parts & Items Table */}
            {items.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
                <div className="p-4 border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Order Parts & Items ({items.length})</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
                      <tr>
                        <th className="px-3 py-2.5">Part No</th>
                        <th className="px-3 py-2.5">Description</th>
                        <th className="px-3 py-2.5 text-right">Req Qty</th>
                        <th className="px-3 py-2.5 text-right">Avail Qty</th>
                        <th className="px-3 py-2.5 text-right">Dispatched</th>
                        <th className="px-3 py-2.5 text-right">Delivered</th>
                        <th className="px-3 py-2.5 text-right">Unit Price</th>
                        <th className="px-3 py-2.5 text-right">Total Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-slate-800 dark:text-slate-300">
                      {items.map((item) => (
                        <tr key={item.orderItemId || item.partNo}>
                          <td className="px-3 py-2.5 font-mono font-medium text-slate-900 dark:text-slate-100">{item.partNo}</td>
                          <td className="px-3 py-2.5 max-w-[160px] truncate">{item.description || '—'}</td>
                          <td className="px-3 py-2.5 text-right font-semibold">{item.requiredQty || item.orderedQty}</td>
                          <td className="px-3 py-2.5 text-right font-medium text-emerald-700 dark:text-emerald-400">{item.availableQty || 0}</td>
                          <td className="px-3 py-2.5 text-right font-medium text-indigo-700 dark:text-indigo-400">{item.dispatchedQty || 0}</td>
                          <td className="px-3 py-2.5 text-right font-medium text-teal-700 dark:text-teal-400">{item.deliveredQty || 0}</td>
                          <td className="px-3 py-2.5 text-right">{formatCurrency(item.unitPrice)}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(item.totalAmount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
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

      {/* MODAL: Verify Payment */}
      {showVerifyPaymentModal && payment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Verify Payment</h3>
              <button type="button" onClick={() => setShowVerifyPaymentModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
            </div>
            <form onSubmit={handleVerifyPaymentSubmit} className="space-y-4 text-xs">
              <div className="bg-cyan-50/70 p-3 rounded-lg border border-cyan-100 dark:bg-slate-800 dark:border-slate-700 space-y-1">
                <p className="font-semibold text-cyan-900 dark:text-cyan-300">Payment ID: {paymentId}</p>
                <p className="text-slate-600 dark:text-slate-400">Amount: <b className="text-slate-900 dark:text-slate-100">{formatCurrency(payment.paymentAmount || payment.invoiceAmount)}</b></p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Payment Mode</label>
                <input
                  type="text"
                  placeholder="Bank Transfer / Cheque / UPI"
                  value={verifyPaymentForm.paymentMode}
                  onChange={(e) => setVerifyPaymentForm((prev) => ({ ...prev, paymentMode: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transaction Reference</label>
                <input
                  type="text"
                  placeholder="Reference number"
                  value={verifyPaymentForm.transactionReference}
                  onChange={(e) => setVerifyPaymentForm((prev) => ({ ...prev, transactionReference: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Bank Name</label>
                <input
                  type="text"
                  placeholder="Bank Name"
                  value={verifyPaymentForm.bank}
                  onChange={(e) => setVerifyPaymentForm((prev) => ({ ...prev, bank: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Verification Remark</label>
                <input
                  type="text"
                  placeholder="Verified by Accounts team"
                  value={verifyPaymentForm.remark}
                  onChange={(e) => setVerifyPaymentForm((prev) => ({ ...prev, remark: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowVerifyPaymentModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-lg bg-cyan-600 px-4 py-1.5 font-semibold text-white hover:bg-cyan-700 disabled:opacity-50"
                >
                  {actionLoading ? 'Verifying...' : 'Verify & Move to Dispatch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
