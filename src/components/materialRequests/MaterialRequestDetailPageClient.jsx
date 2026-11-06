'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, AlertCircle, ClipboardList, CheckCircle2, Clock, Truck, ShieldCheck, XCircle } from 'lucide-react';
import { TableSkeleton } from '@/components/ui/States';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';

export default function MaterialRequestDetailPageClient({ mrId }) {
  const router = useRouter();
  const [mrDetail, setMrDetail] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadData = useCallback(async () => {
    if (!mrId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/material-requests/${mrId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Material Request details');

      setMrDetail(json.data);

      if (json.data?.orderId) {
        const timelineRes = await fetch(`/api/orders/${json.data.orderId}/timeline`).catch(() => null);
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
  }, [mrId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleBack = () => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/orders/material-requests');
    }
  };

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
            <ArrowLeft size={16} /> Back to Material Requests
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">Material Request: {mrId}</h1>
              <span className="inline-flex rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-semibold text-purple-700 ring-1 ring-inset ring-purple-200">
                {mrDetail?.status || 'Pending'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Order ID: <span className="font-mono font-medium text-slate-800">{mrDetail?.orderId || '—'}</span> ·
              Customer: <span className="font-medium text-slate-800">{mrDetail?.customerName || '—'}</span>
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
        <TableSkeleton rows={5} cols={6} />
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800">
          <AlertCircle size={24} className="mx-auto mb-2 text-rose-600" />
          <p className="font-semibold">{error}</p>
          <button type="button" onClick={loadData} className="mt-3 rounded-lg bg-white border border-rose-200 px-4 py-1.5 text-xs font-medium text-rose-700 shadow-sm">
            Retry
          </button>
        </div>
      ) : mrDetail ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Overview Card */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm text-xs">
              <div>
                <p className="text-slate-500">Required Qty</p>
                <p className="text-sm font-bold text-slate-900">{mrDetail.requiredQty || 0}</p>
              </div>
              <div>
                <p className="text-slate-500">Available Qty</p>
                <p className="text-sm font-bold text-emerald-700">{mrDetail.availableQty || 0}</p>
              </div>
              <div>
                <p className="text-slate-500">Shortage Qty</p>
                <p className="text-sm font-bold text-rose-700">{mrDetail.shortQty || 0}</p>
              </div>
              <div>
                <p className="text-slate-500">Request Date</p>
                <p className="text-sm font-semibold text-slate-800">{formatDisplayDate(mrDetail.requestDate) || '—'}</p>
              </div>
            </div>

            {/* Arrangement Details */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Procurement & Arrangement Details</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs">
                <div>
                  <p className="text-slate-500">Arranging From</p>
                  <p className="font-semibold text-slate-900">{mrDetail.arrangingFrom || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Arrangement Order Number</p>
                  <p className="font-semibold text-slate-900">{mrDetail.arrangementOrderNumber || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Arrangement Order Date</p>
                  <p className="font-medium text-slate-800">{formatDisplayDate(mrDetail.arrangementOrderDate) || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Delivery Under</p>
                  <p className="font-medium text-slate-800">{mrDetail.deliveryUnder || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Tracking ID</p>
                  <p className="font-medium text-slate-800 font-mono">{mrDetail.trackingId || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Estimated Time Arrival (ETA)</p>
                  <p className="font-medium text-slate-800">{mrDetail.estimatedTimeArrival || '—'}</p>
                </div>
              </div>
            </div>

            {/* Order Items */}
            {mrDetail.items && mrDetail.items.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-200 bg-slate-50">
                  <h2 className="text-sm font-bold text-slate-900">Requested Items ({mrDetail.items.length})</h2>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5">Part No</th>
                      <th className="px-4 py-2.5">Description</th>
                      <th className="px-4 py-2.5 text-right">Req Qty</th>
                      <th className="px-4 py-2.5 text-right">Avail Qty</th>
                      <th className="px-4 py-2.5 text-right">Short Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {mrDetail.items.map((i) => (
                      <tr key={i.orderItemId || i.partNo}>
                        <td className="px-4 py-2.5 font-mono font-medium text-slate-900">{i.partNo}</td>
                        <td className="px-4 py-2.5">{i.description || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-semibold">{i.requiredQty}</td>
                        <td className="px-4 py-2.5 text-right text-emerald-700">{i.availableQty}</td>
                        <td className="px-4 py-2.5 text-right text-rose-700 font-semibold">{i.shortQty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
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
