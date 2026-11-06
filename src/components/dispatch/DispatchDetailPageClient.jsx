'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, AlertCircle, Truck, CheckCircle2, MapPin } from 'lucide-react';
import { TableSkeleton } from '@/components/ui/States';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';

export default function DispatchDetailPageClient({ dispatchId }) {
  const router = useRouter();
  const [dispatchDetail, setDispatchDetail] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadData = useCallback(async () => {
    if (!dispatchId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/dispatch/${dispatchId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Dispatch details');

      setDispatchDetail(json.data);

      const orderId = json.data?.dispatch?.orderId;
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
  }, [dispatchId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleBack = () => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/dispatch');
    }
  };

  const dispatch = dispatchDetail?.dispatch;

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
            <ArrowLeft size={16} /> Back to Dispatch
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">
                Dispatch: {dispatch?.dispatchNumber || dispatchId}
              </h1>
              <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', dispatch?.dispatchStatus === 'Completed' ? 'bg-indigo-50 text-indigo-700 ring-indigo-200' : 'bg-amber-50 text-amber-700 ring-amber-200')}>
                {dispatch?.dispatchStatus || 'Pending'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Order ID: <span className="font-mono font-medium text-slate-800">{dispatch?.orderId || '—'}</span> ·
              Customer: <span className="font-medium text-slate-800">{dispatch?.customerName || '—'}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadData}
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 shadow-sm hover:bg-slate-50"
        >
          <RefreshCw size={14} className={cn(loading && 'animate-spin')} /> Refresh
        </button>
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
      ) : dispatch ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Dispatch Overview */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Dispatch Information</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-xs">
                <div>
                  <p className="text-slate-500">Transporter</p>
                  <p className="font-semibold text-slate-900">{dispatch.transporter || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">LR Number</p>
                  <p className="font-mono font-semibold text-slate-900">{dispatch.lrNumber || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Vehicle Number</p>
                  <p className="font-medium text-slate-800">{dispatch.vehicleNumber || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Dispatch Date</p>
                  <p className="font-medium text-slate-800">{formatDisplayDate(dispatch.dispatchDate) || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Prepared By</p>
                  <p className="font-medium text-slate-800">{dispatch.preparedBy || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Approved By</p>
                  <p className="font-medium text-slate-800">{dispatch.approvedBy || '—'}</p>
                </div>
              </div>
            </div>

            {/* Address */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-2">
              <h2 className="text-sm font-bold text-slate-900">Dispatch Address</h2>
              <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-100">{dispatch.dispatchAddress || '—'}</p>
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
