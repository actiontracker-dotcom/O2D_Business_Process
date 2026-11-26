'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Package, Truck, CheckCircle2, Clock, AlertCircle, FileText, ExternalLink } from 'lucide-react';
import { TableSkeleton, ErrorState } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { useAppShell } from '@/components/layout/AppShell';
import { LIFECYCLE_BADGE_CLASS } from '@/lib/orders/orderLifecycle';

export default function PartialDeliverDetailPageClient({ orderId }) {
  const router = useRouter();
  const { setTitle } = useAppShell();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadData = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/partial-deliver/${orderId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load partial deliver details');
      setData(json.data);
      if (json.data?.order?.customerName) {
        setTitle(`Partial Deliver: ${json.data.order.customerName}`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [orderId, setTitle]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleBack = () => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/partial-deliver');
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <TableSkeleton rows={4} cols={6} />
      </div>
    );
  }

  if (error || !data) {
    return <ErrorState message={error || 'Failed to load order'} onRetry={loadData} />;
  }

  const order = data.order || {};
  const summary = data.summary || {};
  const items = summary.items || [];
  const dispatches = data.dispatches || [];
  const deliveries = data.deliveries || [];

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
            <ArrowLeft size={16} /> Back to Partial Deliver
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                Order {order.orderNumber || order.orderId}
              </h1>
              <span
                className={cn(
                  'inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
                  LIFECYCLE_BADGE_CLASS[order.orderStatus] || 'bg-slate-100 text-slate-600 ring-slate-200'
                )}
              >
                {order.orderStatus}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Customer: <span className="font-semibold text-slate-800 dark:text-slate-200">{order.customerName}</span> · Order Date: {formatDisplayDate(order.orderDate)}
            </p>
          </div>
        </div>
      </div>

      {/* Section 1: Order Summary KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-6">
        <div className="card p-3.5 bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-800 rounded-xl shadow-xs">
          <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Total Value</p>
          <p className="text-sm font-bold text-slate-900 dark:text-slate-100 font-mono mt-1">{formatCurrency(order.totalOrderAmount || 0)}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">{order.financialSummary?.label || 'Payment'}</p>
        </div>

        <div className="card p-3.5 bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-800 rounded-xl shadow-xs">
          <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Ordered Qty</p>
          <p className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-1">{formatNumber(summary.totalOrdered || 0)}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">Total Products</p>
        </div>

        <div className="card p-3.5 bg-blue-50/60 border border-blue-200 dark:bg-blue-950/40 dark:border-blue-900 rounded-xl shadow-xs">
          <p className="text-[10px] font-semibold text-blue-700 dark:text-blue-400 uppercase tracking-wider">Dispatched</p>
          <p className="text-sm font-bold text-blue-700 dark:text-blue-300 mt-1">{formatNumber(summary.totalDispatched || 0)}</p>
          <p className="text-[10px] text-blue-600 dark:text-blue-400 mt-0.5">Total Dispatched</p>
        </div>

        <div className="card p-3.5 bg-emerald-50/60 border border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-900 rounded-xl shadow-xs">
          <p className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider">Delivered</p>
          <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300 mt-1">{formatNumber(summary.totalDelivered || 0)}</p>
          <p className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-0.5">Actually Delivered</p>
        </div>

        <div className="card p-3.5 bg-purple-50/60 border border-purple-200 dark:bg-purple-950/40 dark:border-purple-900 rounded-xl shadow-xs">
          <p className="text-[10px] font-semibold text-purple-700 dark:text-purple-400 uppercase tracking-wider">In Transit</p>
          <p className="text-sm font-bold text-purple-700 dark:text-purple-300 mt-1">{formatNumber(summary.totalInTransit || 0)}</p>
          <p className="text-[10px] text-purple-600 dark:text-purple-400 mt-0.5">Dispatched, Pending Delivery</p>
        </div>

        <div className="card p-3.5 bg-rose-50/60 border border-rose-200 dark:bg-rose-950/40 dark:border-rose-900 rounded-xl shadow-xs">
          <p className="text-[10px] font-semibold text-rose-700 dark:text-rose-400 uppercase tracking-wider">Pending Delivery</p>
          <p className="text-sm font-bold text-rose-700 dark:text-rose-300 mt-1">{formatNumber(summary.totalPendingDelivery || 0)}</p>
          <p className="text-[10px] text-rose-600 dark:text-rose-400 mt-0.5">Remaining Undelivered</p>
        </div>
      </div>

      {/* Section 2: Product-wise Tracking Table */}
      <div className="card p-5 bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-800 rounded-2xl shadow-xs space-y-3">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Product-Wise Fulfillment Tracking</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">Detailed quantity breakdown per ordered product</p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            <thead>
              <tr className="bg-slate-50 text-left font-bold uppercase tracking-wider text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
                <th className="px-4 py-3">Part No & Description</th>
                <th className="px-4 py-3 text-right">Ordered</th>
                <th className="px-4 py-3 text-right">Dispatched</th>
                <th className="px-4 py-3 text-right">Delivered</th>
                <th className="px-4 py-3 text-right">In Transit</th>
                <th className="px-4 py-3 text-right">Pending Dispatch</th>
                <th className="px-4 py-3 text-right">Pending Delivery</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
              {items.map((item) => (
                <tr key={item.orderItemId || item.partNo} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-200">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{item.partNo}</p>
                    <p className="text-[11px] text-slate-500 truncate max-w-xs">{item.description}</p>
                  </td>
                  <td className="px-4 py-3 text-right font-medium text-slate-800 dark:text-slate-200">{formatNumber(item.orderedQty)}</td>
                  <td className="px-4 py-3 text-right font-medium text-blue-600 dark:text-blue-400">{formatNumber(item.dispatchedQty)}</td>
                  <td className="px-4 py-3 text-right font-medium text-emerald-600 dark:text-emerald-400">{formatNumber(item.deliveredQty)}</td>
                  <td className="px-4 py-3 text-right font-medium text-purple-600 dark:text-purple-400">{formatNumber(item.inTransitQty)}</td>
                  <td className="px-4 py-3 text-right font-medium text-amber-600 dark:text-amber-400">{formatNumber(item.pendingDispatchQty)}</td>
                  <td className="px-4 py-3 text-right font-medium text-rose-600 dark:text-rose-400">{formatNumber(item.pendingDeliveryQty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 3: Dispatch History Table */}
      <div className="card p-5 bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-800 rounded-2xl shadow-xs space-y-3">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Truck size={16} className="text-blue-600" />
              Dispatch Transactions History
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">All dispatch records created against Order {order.orderNumber}</p>
          </div>
        </div>

        {dispatches.length === 0 ? (
          <p className="text-xs text-slate-500 italic py-2">No dispatch records found for this order.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              <thead>
                <tr className="bg-slate-50 text-left font-bold uppercase tracking-wider text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
                  <th className="px-4 py-3">Dispatch No</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Transporter</th>
                  <th className="px-4 py-3 text-right">Dispatched Qty</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
                {dispatches.map((disp) => (
                  <tr key={disp.dispatchId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">{disp.dispatchNumber || disp.dispatchId}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-slate-300">{formatDisplayDate(disp.dispatchDate)}</td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{disp.transporter || '—'} {disp.vehicleNumber ? `(${disp.vehicleNumber})` : ''}</td>
                    <td className="px-4 py-3 text-right font-bold text-blue-600 dark:text-blue-400">{formatNumber(disp.dispatchQty || 0)}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                        {disp.dispatchStatus || 'Completed'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => router.push(`/dispatch/${disp.dispatchId}`)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 shadow-2xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        View Dispatch <ExternalLink size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Section 4: Delivery History Table */}
      <div className="card p-5 bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-800 rounded-2xl shadow-xs space-y-3">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <CheckCircle2 size={16} className="text-emerald-600" />
              Delivery Transactions History
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">Actual delivery proof and completion records for Order {order.orderNumber}</p>
          </div>
        </div>

        {deliveries.length === 0 ? (
          <p className="text-xs text-slate-500 italic py-2">No delivery transactions recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              <thead>
                <tr className="bg-slate-50 text-left font-bold uppercase tracking-wider text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
                  <th className="px-4 py-3">Delivery ID</th>
                  <th className="px-4 py-3">Dispatch Ref</th>
                  <th className="px-4 py-3">Delivery Date</th>
                  <th className="px-4 py-3">Received By</th>
                  <th className="px-4 py-3">POD Ref</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
                {deliveries.map((dlv) => (
                  <tr key={dlv.deliveryId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">{dlv.deliveryId}</td>
                    <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">{dlv.dispatchId || '—'}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-slate-300">{formatDisplayDate(dlv.deliveryDate)}</td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{dlv.receivedBy || '—'}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{dlv.podNumber || '—'}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                        {dlv.deliveryStatus || 'Completed'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => router.push(`/delivery/${dlv.deliveryId}`)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 shadow-2xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        View Delivery <ExternalLink size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
