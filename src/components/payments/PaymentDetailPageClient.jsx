'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, AlertCircle, CreditCard, CheckCircle2, DollarSign, Building } from 'lucide-react';
import { TableSkeleton } from '@/components/ui/States';
import { formatCurrency } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';
import { useAppShell } from '@/components/layout/AppShell';

export default function PaymentDetailPageClient({ paymentId, titlePrefix = 'Payment Details' }) {
  const router = useRouter();
  const { setTitle } = useAppShell();
  const [paymentDetail, setPaymentDetail] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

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

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header & Back Button */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 transition-colors"
          >
            <ArrowLeft size={16} /> Back to Payments
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">Payment: {paymentId}</h1>
              <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', payment?.paymentStatus === 'Verified' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-700 ring-amber-200')}>
                {payment?.paymentStatus || 'Pending'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Invoice ID: <span className="font-mono font-medium text-slate-800">{payment?.invoiceId || '—'}</span> ·
              Order ID: <span className="font-mono font-medium text-slate-800">{payment?.orderId || '—'}</span>
            </p>
          </div>
        </div>

      </div>

      {loading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800">
          <AlertCircle size={24} className="mx-auto mb-2 text-rose-600" />
          <p className="font-semibold">{error}</p>
          <button type="button" onClick={loadData} className="mt-3 rounded-lg bg-white border border-rose-200 px-4 py-1.5 text-xs font-medium text-rose-700 shadow-sm">
            Retry
          </button>
        </div>
      ) : payment ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Payment Details Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Payment Details</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-xs">
                <div>
                  <p className="text-slate-500">Payment Amount</p>
                  <p className="text-base font-bold text-emerald-700">{formatCurrency(payment.paymentAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Invoice Amount</p>
                  <p className="text-base font-bold text-slate-900">{formatCurrency(payment.invoiceAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Payment Mode</p>
                  <p className="font-semibold text-slate-900">{payment.paymentMode || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Transaction Reference</p>
                  <p className="font-mono font-semibold text-slate-900">{payment.transactionReference || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Bank Name</p>
                  <p className="font-medium text-slate-800">{payment.bank || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Payment Date</p>
                  <p className="font-medium text-slate-800">{formatDisplayDate(payment.paymentDate) || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Verified By</p>
                  <p className="font-medium text-slate-800">{payment.verifiedBy || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Verification Date</p>
                  <p className="font-medium text-slate-800">{formatDisplayDate(payment.verificationDate) || '—'}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Timeline Column */}
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Order History Timeline</h2>
              <TrackerTimeline timeline={timeline} layout="vertical" />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
