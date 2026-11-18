'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, AlertCircle, PackageCheck, CheckCircle2, FileCheck } from 'lucide-react';
import { TableSkeleton } from '@/components/ui/States';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';
import { useAppShell } from '@/components/layout/AppShell';

export default function DeliveryDetailPageClient({ deliveryId, titlePrefix = 'Delivery Details' }) {
  const router = useRouter();
  const { setTitle } = useAppShell();
  const [deliveryDetail, setDeliveryDetail] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const customerName = deliveryDetail?.delivery?.customerName || deliveryDetail?.customerName;

  useEffect(() => {
    if (customerName) {
      setTitle(`${titlePrefix}: ${customerName}`);
    }
  }, [customerName, titlePrefix, setTitle]);

  const loadData = useCallback(async () => {
    if (!deliveryId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/delivery/${deliveryId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Delivery details');

      setDeliveryDetail(json.data);

      const orderId = json.data?.delivery?.orderId;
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
  }, [deliveryId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleBack = () => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/delivery');
    }
  };

  const delivery = deliveryDetail?.delivery;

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
            <ArrowLeft size={16} /> Back to Delivery
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">Delivery: {deliveryId}</h1>
              <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', delivery?.deliveryStatus === 'Completed' || delivery?.deliveryStatus === 'Verified' ? 'bg-teal-50 text-teal-700 ring-teal-200' : 'bg-amber-50 text-amber-700 ring-amber-200')}>
                {delivery?.deliveryStatus || 'Pending'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Order ID: <span className="font-mono font-medium text-slate-800">{delivery?.orderId || '—'}</span> ·
              Dispatch ID: <span className="font-mono font-medium text-slate-800">{delivery?.dispatchId || '—'}</span>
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
      ) : delivery ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Delivery Information */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Delivery & POD Information</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-xs">
                <div>
                  <p className="text-slate-500">Delivery Date</p>
                  <p className="font-semibold text-slate-900">{formatDisplayDate(delivery.deliveryDate) || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">POD Number</p>
                  <p className="font-mono font-semibold text-slate-900">{delivery.podNumber || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Received By</p>
                  <p className="font-medium text-slate-800">{delivery.receivedBy || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Receiver Contact</p>
                  <p className="font-medium text-slate-800">{delivery.receiverContact || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Verified By</p>
                  <p className="font-medium text-slate-800">{delivery.verifiedBy || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Verification Date</p>
                  <p className="font-medium text-slate-800">{formatDisplayDate(delivery.verificationDate) || '—'}</p>
                </div>
              </div>
            </div>

            {delivery.deliveryRemark && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-2">
                <h2 className="text-sm font-bold text-slate-900">Delivery Remark</h2>
                <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-100">{delivery.deliveryRemark}</p>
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
