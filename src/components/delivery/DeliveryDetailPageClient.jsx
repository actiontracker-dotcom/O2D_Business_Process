'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, PackageCheck, CheckCircle2, AlertCircle, XCircle, X } from 'lucide-react';
import { TableSkeleton } from '@/components/ui/States';
import { formatCurrency } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';
import { useAppShell } from '@/components/layout/AppShell';
import { useSession } from '@/hooks/useSession';
import { moduleCanAct } from '@/lib/orders/orderLifecycle';

export default function DeliveryDetailPageClient({ deliveryId, titlePrefix = 'Delivery Details' }) {
  const router = useRouter();
  const sessionUser = useSession();
  const { setTitle } = useAppShell();

  const [deliveryDetail, setDeliveryDetail] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Workflow Action State
  const [actionLoading, setActionLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [showCompleteDeliveryModal, setShowCompleteDeliveryModal] = useState(false);
  const [deliveryForm, setDeliveryForm] = useState({
    receivedBy: '',
    receiverContact: '',
    podNumber: '',
    podFile: '',
    remark: '',
  });
  const [itemDeliveredQtys, setItemDeliveredQtys] = useState({});

  const delivery = deliveryDetail?.delivery || deliveryDetail;
  const items = deliveryDetail?.items || [];
  const customerName = delivery?.customerName || deliveryDetail?.customerName;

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

      const orderId = json.data?.orderId || json.data?.delivery?.orderId;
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

  const canCompleteDelivery = moduleCanAct('completeDelivery', sessionUser);
  const isCompleted = delivery?.deliveryStatus?.toLowerCase() === 'completed' || delivery?.deliveryStatus?.toLowerCase() === 'verified';

  const openCompleteDeliveryModal = () => {
    setDeliveryForm({
      receivedBy: delivery?.receivedBy || '',
      receiverContact: delivery?.receiverContact || '',
      podNumber: delivery?.podNumber || '',
      podFile: delivery?.podFile || '',
      remark: delivery?.deliveryRemark || '',
    });

    const initialQtys = {};
    items.forEach((item) => {
      const dispatched = item.dispatchedQty || 0;
      const delivered = item.deliveredQty || 0;
      initialQtys[item.orderItemId || item.partNo] = Math.max(dispatched - delivered, 0);
    });
    setItemDeliveredQtys(initialQtys);

    setShowCompleteDeliveryModal(true);
  };

  const handleCompleteDeliverySubmit = async (e) => {
    e.preventDefault();
    if (!deliveryId) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const verifier = sessionUser?.user?.fullName || sessionUser?.user?.username || 'Admin';

      const deliveryItems = items.map((item) => ({
        orderItemId: item.orderItemId,
        partNo: item.partNo,
        deliveredQty: Number(
          itemDeliveredQtys[item.orderItemId || item.partNo] ??
            Math.max((item.dispatchedQty || 0) - (item.deliveredQty || 0), 0)
        ),
      }));

      const res = await fetch(`/api/delivery/${deliveryId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: {
            'Delivery Status': 'Completed',
            'Received By': deliveryForm.receivedBy || delivery?.receivedBy || '',
            'Receiver Contact': deliveryForm.receiverContact || delivery?.receiverContact || '',
            'POD Number': deliveryForm.podNumber || delivery?.podNumber || '',
            'POD File': deliveryForm.podFile || delivery?.podFile || '',
            'Verified By': verifier,
            'Delivery Remark': deliveryForm.remark || delivery?.deliveryRemark || '',
            items: deliveryItems,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to complete delivery');

      setActionMessage(`Delivery ${deliveryId} completed successfully by ${verifier}. Order status updated.`);
      setShowCompleteDeliveryModal(false);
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
            <ArrowLeft size={16} /> Back to Delivery
          </button>
          <div>
            <div className="flex items-center gap-2">
              {loading ? (
                <div className="h-6 w-48 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              ) : (
                <>
                  <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Delivery: {deliveryId}</h1>
                  <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', isCompleted ? 'bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-950/60 dark:text-teal-400' : 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400')}>
                    {delivery?.deliveryStatus || 'Pending'}
                  </span>
                </>
              )}
            </div>
            {loading ? (
              <div className="mt-1 h-3.5 w-60 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Order ID: <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{delivery?.orderId || '—'}</span> ·
                Dispatch ID: <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{delivery?.dispatchId || '—'}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {delivery && canCompleteDelivery && !isCompleted && (
            <button
              type="button"
              onClick={openCompleteDeliveryModal}
              disabled={actionLoading}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition-colors"
            >
              <PackageCheck size={15} /> Complete Delivery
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
      ) : delivery ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Delivery Information */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">Delivery & POD Information</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-xs">
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Delivery Date</p>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">{formatDisplayDate(delivery.deliveryDate) || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">POD Number</p>
                  <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">{delivery.podNumber || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Received By</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{delivery.receivedBy || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Receiver Contact</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{delivery.receiverContact || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Verified By</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{delivery.verifiedBy || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Verification Date</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{formatDisplayDate(delivery.verificationDate) || '—'}</p>
                </div>
              </div>
            </div>

            {delivery.deliveryRemark && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-2 dark:border-slate-800 dark:bg-slate-900">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Delivery Remark</h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-lg border border-slate-100 dark:border-slate-800">{delivery.deliveryRemark}</p>
              </div>
            )}

            {/* Order Parts & Items Table */}
            {items.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
                <div className="p-4 border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Delivered Order Parts & Items ({items.length})</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
                      <tr>
                        <th className="px-3 py-2.5">Part No</th>
                        <th className="px-3 py-2.5">Description</th>
                        <th className="px-3 py-2.5 text-left">Req Qty</th>
                        <th className="px-3 py-2.5 text-left">Avail Qty</th>
                        <th className="px-3 py-2.5 text-left">Dispatched</th>
                        <th className="px-3 py-2.5 text-left">Delivered</th>
                        <th className="px-3 py-2.5 text-left">Unit Price</th>
                        <th className="px-3 py-2.5 text-left">Total Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-slate-800 dark:text-slate-300">
                      {items.map((item) => (
                        <tr key={item.orderItemId || item.partNo}>
                          <td className="px-3 py-2.5 font-mono font-medium text-slate-900 dark:text-slate-100">{item.partNo}</td>
                          <td className="px-3 py-2.5 max-w-[160px] truncate">{item.description || '—'}</td>
                          <td className="px-3 py-2.5 text-left font-semibold">{item.requiredQty || item.orderedQty}</td>
                          <td className="px-3 py-2.5 text-left font-medium text-emerald-700 dark:text-emerald-400">{item.availableQty || 0}</td>
                          <td className="px-3 py-2.5 text-left font-medium text-indigo-700 dark:text-indigo-400">{item.dispatchedQty || 0}</td>
                          <td className="px-3 py-2.5 text-left font-bold text-teal-700 dark:text-teal-400">{item.deliveredQty || 0}</td>
                          <td className="px-3 py-2.5 text-left">{formatCurrency(item.unitPrice)}</td>
                          <td className="px-3 py-2.5 text-left font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(item.totalAmount)}</td>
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

      {/* MODAL: Complete Delivery */}
      {showCompleteDeliveryModal && delivery && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Complete Delivery</h3>
              <button type="button" onClick={() => setShowCompleteDeliveryModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
            </div>
            <form onSubmit={handleCompleteDeliverySubmit} className="space-y-4 text-xs">
              <div className="bg-teal-50/70 p-3 rounded-lg border border-teal-100 dark:bg-slate-800 dark:border-slate-700 space-y-1">
                <p className="font-semibold text-teal-900 dark:text-teal-300">Delivery ID: {deliveryId}</p>
                <p className="text-slate-600 dark:text-slate-400">Dispatch ID: <b className="text-slate-900 dark:text-slate-100">{delivery.dispatchId}</b></p>
              </div>

              {items.length > 0 && (
                <div className="space-y-1.5 border-t border-b border-slate-100 py-3 dark:border-slate-800">
                  <label className="block font-semibold text-slate-800 dark:text-slate-200">Product-Wise Delivered Quantity</label>
                  <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-50 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                        <tr>
                          <th className="p-2">Part No</th>
                          <th className="p-2 text-right">Dispatched</th>
                          <th className="p-2 text-right">Delivered</th>
                          <th className="p-2 text-right">Deliver Qty</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {items.map((item) => {
                          const key = item.orderItemId || item.partNo;
                          const dispatched = item.dispatchedQty || 0;
                          const delivered = item.deliveredQty || 0;
                          const maxDeliverable = Math.max(dispatched - delivered, 0);
                          return (
                            <tr key={key}>
                              <td className="p-2 font-mono font-medium text-slate-800 dark:text-slate-200">{item.partNo}</td>
                              <td className="p-2 text-right font-semibold text-blue-600 dark:text-blue-400">{dispatched}</td>
                              <td className="p-2 text-right font-semibold text-slate-600 dark:text-slate-400">{delivered}</td>
                              <td className="p-2 text-right">
                                <input
                                  type="number"
                                  min={0}
                                  max={maxDeliverable}
                                  value={itemDeliveredQtys[key] ?? maxDeliverable}
                                  onChange={(e) => {
                                    const val = Math.max(0, Math.min(Number(e.target.value) || 0, maxDeliverable));
                                    setItemDeliveredQtys((prev) => ({ ...prev, [key]: val }));
                                  }}
                                  className="w-16 rounded border border-slate-300 p-1 text-right font-bold text-emerald-700 dark:bg-slate-800 dark:border-slate-700 dark:text-emerald-400"
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Received By (Customer Contact)</label>
                <input
                  type="text"
                  placeholder="Person name at receiving end"
                  value={deliveryForm.receivedBy}
                  onChange={(e) => setDeliveryForm((prev) => ({ ...prev, receivedBy: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Receiver Contact Number</label>
                <input
                  type="text"
                  placeholder="Phone number"
                  value={deliveryForm.receiverContact}
                  onChange={(e) => setDeliveryForm((prev) => ({ ...prev, receiverContact: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">POD Number</label>
                <input
                  type="text"
                  placeholder="Proof of Delivery Number"
                  value={deliveryForm.podNumber}
                  onChange={(e) => setDeliveryForm((prev) => ({ ...prev, podNumber: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">POD File URL / Reference</label>
                <input
                  type="text"
                  placeholder="URL or document reference"
                  value={deliveryForm.podFile}
                  onChange={(e) => setDeliveryForm((prev) => ({ ...prev, podFile: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Delivery Remark</label>
                <input
                  type="text"
                  placeholder="Optional remark"
                  value={deliveryForm.remark}
                  onChange={(e) => setDeliveryForm((prev) => ({ ...prev, remark: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCompleteDeliveryModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {actionLoading ? 'Completing...' : 'Complete Delivery'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
