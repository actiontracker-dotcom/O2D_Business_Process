'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, AlertCircle, Truck, CheckCircle2, MapPin, XCircle, X } from 'lucide-react';
import { TableSkeleton } from '@/components/ui/States';
import { formatCurrency } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';
import { useAppShell } from '@/components/layout/AppShell';
import { useSession } from '@/hooks/useSession';
import { moduleCanAct } from '@/lib/orders/orderLifecycle';
import { TRANSPORT_PAY_BY_OPTIONS, serializeTransporter } from '@/lib/dispatch/transportMeta.mjs';

export default function DispatchDetailPageClient({ dispatchId, titlePrefix = 'Dispatch Details' }) {
  const router = useRouter();
  const sessionUser = useSession();
  const { setTitle } = useAppShell();

  const [dispatchDetail, setDispatchDetail] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Workflow Action State
  const [actionLoading, setActionLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [showCompleteDispatchModal, setShowCompleteDispatchModal] = useState(false);
  const [editingDispatchInfo, setEditingDispatchInfo] = useState(false);
  const [dispatchForm, setDispatchForm] = useState({
    transporter: '',
    transportPayBy: '',
    transportAmount: '',
    vehicleNumber: '',
    lrNumber: '',
    dispatchDate: '',
    dispatchAddress: '',
    remark: '',
  });

  const dispatch = dispatchDetail?.dispatch || dispatchDetail;
  const items = dispatchDetail?.items || [];
  const customerName = dispatch?.customerName || dispatchDetail?.customerName;

  useEffect(() => {
    if (customerName) {
      setTitle(`${titlePrefix}: ${customerName}`);
    }
  }, [customerName, titlePrefix, setTitle]);

  const loadData = useCallback(async () => {
    if (!dispatchId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/dispatch/${dispatchId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Dispatch details');

      setDispatchDetail(json.data);
      const loadedDispatch = json.data?.dispatch || json.data;
      if (loadedDispatch) {
        const isoDate = loadedDispatch.dispatchDate && /^\d{4}-\d{2}-\d{2}/.test(loadedDispatch.dispatchDate)
          ? loadedDispatch.dispatchDate.slice(0, 10)
          : new Date().toISOString().slice(0, 10);
        setDispatchForm({
          transporter: loadedDispatch.transporter || '',
          transportPayBy: loadedDispatch.transportPayBy || '',
          transportAmount: loadedDispatch.transportAmount != null ? String(loadedDispatch.transportAmount) : '',
          vehicleNumber: loadedDispatch.vehicleNumber || '',
          lrNumber: loadedDispatch.lrNumber || '',
          dispatchDate: isoDate,
          dispatchAddress: loadedDispatch.dispatchAddress || '',
          remark: loadedDispatch.remark || '',
        });
      }

      const orderId = json.data?.orderId || json.data?.dispatch?.orderId;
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

  const canCompleteDispatch = moduleCanAct('completeDispatch', sessionUser);
  const isDispatchCompleted = dispatch?.dispatchStatus?.toLowerCase() === 'completed';
  const isCompleted = isDispatchCompleted;
  const orderLifecycle = (dispatch?.orderLifecycle || '').toLowerCase();
  const isOrderInDeliveryOrLater = ['delivery', 'delivered', 'closed'].includes(orderLifecycle);

  const isFulfillmentDispatch = dispatchId?.startsWith('FD-');
  const hasDispatchInfo = Boolean(
    dispatch?.transporter?.trim() ||
    dispatch?.lrNumber?.trim() ||
    dispatch?.vehicleNumber?.trim()
  );
  const showCompleteDispatchBtn = dispatch && canCompleteDispatch && !isDispatchCompleted;
  const showMoveToDeliveryBtn = dispatch && canCompleteDispatch && isDispatchCompleted && !isOrderInDeliveryOrLater;

  const handleSaveFulfillmentDispatchInfo = async (e) => {
    e.preventDefault();
    if (!dispatchId) return;
    if (!dispatchForm.transporter.trim() && !dispatchForm.lrNumber.trim() && !dispatchForm.vehicleNumber.trim()) {
      setActionError('Enter at least Transporter, LR Number, or Vehicle Number.');
      return;
    }
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/dispatch/${dispatchId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'saveDispatchInfo',
          updates: {
            Transporter: serializeTransporter({
              name: dispatchForm.transporter.trim(),
              payBy: dispatchForm.transportPayBy,
              amount: dispatchForm.transportAmount,
            }),
            transportPayBy: dispatchForm.transportPayBy,
            transportAmount: dispatchForm.transportAmount,
            'LR Number': dispatchForm.lrNumber.trim(),
            'Vehicle Number': dispatchForm.vehicleNumber.trim(),
            'Dispatch Date': dispatchForm.dispatchDate || '',
            'Dispatch Address': dispatchForm.dispatchAddress.trim(),
            Remark: dispatchForm.remark.trim(),
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save dispatch details');
      setActionMessage('Dispatch details saved! This batch is now available on the Delivery page to record POD.');
      setEditingDispatchInfo(false);
      await loadData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleMoveToDeliverySubmit = async () => {
    if (!dispatchId) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/dispatch/${dispatchId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to move order to Delivery');

      setActionMessage(`Order ${json.orderId || ''} successfully moved to Delivery stage.`);
      loadData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const openCompleteDispatchModal = () => {
    setDispatchForm({
      transporter: dispatch?.transporter || '',
      transportPayBy: dispatch?.transportPayBy || '',
      transportAmount: dispatch?.transportAmount != null ? String(dispatch.transportAmount) : '',
      vehicleNumber: dispatch?.vehicleNumber || '',
      lrNumber: dispatch?.lrNumber || '',
      dispatchDate: dispatch?.dispatchDate && /^\d{4}-\d{2}-\d{2}/.test(dispatch.dispatchDate) ? dispatch.dispatchDate.slice(0, 10) : '',
      dispatchAddress: dispatch?.dispatchAddress || '',
      remark: dispatch?.remark || '',
    });
    setShowCompleteDispatchModal(true);
  };

  const handleCompleteDispatchSubmit = async (e) => {
    e.preventDefault();
    if (!dispatchId) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const verifier = sessionUser?.user?.fullName || sessionUser?.user?.username || 'Admin';
      const res = await fetch(`/api/dispatch/${dispatchId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: {
            'Dispatch Status': 'Completed',
            'Transporter': serializeTransporter({
              name: dispatchForm.transporter || dispatch?.transporter || '',
              payBy: dispatchForm.transportPayBy || dispatch?.transportPayBy || '',
              amount: dispatchForm.transportAmount !== '' ? dispatchForm.transportAmount : dispatch?.transportAmount,
            }),
            'Vehicle Number': dispatchForm.vehicleNumber || dispatch?.vehicleNumber || '',
            'LR Number': dispatchForm.lrNumber || dispatch?.lrNumber || '',
            'Dispatch Address': dispatchForm.dispatchAddress || dispatch?.dispatchAddress || '',
            'Approved By': verifier,
            'Remark': dispatchForm.remark || dispatch?.remark || '',
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to complete dispatch');

      setActionMessage(`Dispatch ${dispatch?.dispatchNumber || dispatchId} completed successfully by ${verifier}. Click Move to Delivery to advance the order.`);
      setShowCompleteDispatchModal(false);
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
            <ArrowLeft size={16} /> Back to Dispatch
          </button>
          <div>
            <div className="flex items-center gap-2">
              {loading ? (
                <div className="h-6 w-52 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              ) : (
                <>
                  <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                    Dispatch: {dispatch?.dispatchNumber || dispatchId}
                  </h1>
                  <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', isCompleted ? 'bg-indigo-50 text-indigo-700 ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-400' : 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400')}>
                    {dispatch?.dispatchStatus || 'Pending'}
                  </span>
                </>
              )}
            </div>
            {loading ? (
              <div className="mt-1 h-3.5 w-64 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Order ID: <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{dispatch?.orderId || '—'}</span> ·
                Customer: <span className="font-medium text-slate-800 dark:text-slate-200">{dispatch?.customerName || '—'}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {showCompleteDispatchBtn && (
            <button
              type="button"
              onClick={openCompleteDispatchModal}
              disabled={actionLoading}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Truck size={15} /> Complete Dispatch & Move to Delivery
            </button>
          )}

          {showMoveToDeliveryBtn && !dispatchId?.startsWith('FD-') && (
            <button
              type="button"
              onClick={handleMoveToDeliverySubmit}
              disabled={actionLoading}
              className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Truck size={15} /> Move Order to Delivery
            </button>
          )}

          {isDispatchCompleted && isOrderInDeliveryOrLater && (
            isFulfillmentDispatch && !hasDispatchInfo ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">
                <Truck size={13} /> Enter Dispatch Details
              </span>
            ) : (
              <a
                href="/delivery"
                className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-700 ring-1 ring-inset ring-teal-200 hover:bg-teal-100"
              >
                <CheckCircle2 size={13} /> Ready on Delivery →
              </a>
            )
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
      ) : dispatch ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Dispatch Overview */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Dispatch Information</h2>
                {isFulfillmentDispatch && hasDispatchInfo && !editingDispatchInfo && (
                  <button
                    type="button"
                    onClick={() => setEditingDispatchInfo(true)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                  >
                    Edit Dispatch Info
                  </button>
                )}
              </div>
              {isFulfillmentDispatch && (!hasDispatchInfo || editingDispatchInfo) ? (
                <form onSubmit={handleSaveFulfillmentDispatchInfo} className="space-y-4 text-xs">
                  <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    Enter how this batch was dispatched. After saving, this order will appear on the <strong>Delivery</strong> page to record delivery & POD.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Transporter Name *</span>
                      <input
                        type="text"
                        placeholder="e.g. V-Trans / Blue Dart"
                        value={dispatchForm.transporter}
                        onChange={(e) => setDispatchForm((prev) => ({ ...prev, transporter: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Transport Pay By</span>
                      <select
                        value={dispatchForm.transportPayBy}
                        onChange={(e) => setDispatchForm((prev) => ({ ...prev, transportPayBy: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                      >
                        <option value="">Select...</option>
                        {TRANSPORT_PAY_BY_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Transport Amount (₹)</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        placeholder="e.g. 500"
                        value={dispatchForm.transportAmount}
                        onChange={(e) => setDispatchForm((prev) => ({ ...prev, transportAmount: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700 dark:text-slate-300">LR Number / Waybill</span>
                      <input
                        type="text"
                        placeholder="e.g. LR-987654"
                        value={dispatchForm.lrNumber}
                        onChange={(e) => setDispatchForm((prev) => ({ ...prev, lrNumber: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Vehicle Number</span>
                      <input
                        type="text"
                        placeholder="e.g. CG-04-AB-1234"
                        value={dispatchForm.vehicleNumber}
                        onChange={(e) => setDispatchForm((prev) => ({ ...prev, vehicleNumber: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Dispatch Date</span>
                      <input
                        type="date"
                        value={dispatchForm.dispatchDate}
                        onChange={(e) => setDispatchForm((prev) => ({ ...prev, dispatchDate: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                      />
                    </label>
                  </div>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Dispatch Address</span>
                    <textarea
                      rows={2}
                      placeholder="Destination delivery address"
                      value={dispatchForm.dispatchAddress}
                      onChange={(e) => setDispatchForm((prev) => ({ ...prev, dispatchAddress: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Remark</span>
                    <input
                      type="text"
                      placeholder="Optional dispatch remark"
                      value={dispatchForm.remark}
                      onChange={(e) => setDispatchForm((prev) => ({ ...prev, remark: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                    />
                  </label>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={actionLoading}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      <Truck size={14} />
                      {actionLoading ? 'Saving...' : 'Save Dispatch Info & Send to Delivery'}
                    </button>
                    {editingDispatchInfo && (
                      <button
                        type="button"
                        onClick={() => setEditingDispatchInfo(false)}
                        className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-xs">
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Transporter</p>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{dispatch.transporter || '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Transport Pay By</p>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{dispatch.transportPayBy || '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Transport Amount</p>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      {dispatch.transportAmount != null ? formatCurrency(dispatch.transportAmount) : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">LR Number</p>
                    <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">{dispatch.lrNumber || '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Vehicle Number</p>
                    <p className="font-medium text-slate-800 dark:text-slate-200">{dispatch.vehicleNumber || '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Dispatch Date</p>
                    <p className="font-medium text-slate-800 dark:text-slate-200">{formatDisplayDate(dispatch.dispatchDate) || '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Prepared By</p>
                    <p className="font-medium text-slate-800 dark:text-slate-200">{dispatch.preparedBy || '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-slate-400">Approved By</p>
                    <p className="font-medium text-slate-800 dark:text-slate-200">{dispatch.approvedBy || '—'}</p>
                  </div>
                </div>
              )}
            </div>

            {/* Address */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-2 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Dispatch Address</h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-lg border border-slate-100 dark:border-slate-800">{dispatch.dispatchAddress || '—'}</p>
            </div>

            {/* Order Parts & Items Table */}
            {items.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
                <div className="p-4 border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Dispatched Order Parts & Items ({items.length})</h2>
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
                          <td className="px-3 py-2.5 text-left font-bold text-indigo-700 dark:text-indigo-400">{item.dispatchedQty || 0}</td>
                          <td className="px-3 py-2.5 text-left font-medium text-teal-700 dark:text-teal-400">{item.deliveredQty || 0}</td>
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

      {/* MODAL: Complete Dispatch */}
      {showCompleteDispatchModal && dispatch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Complete Dispatch & Move to Delivery</h3>
              <button type="button" onClick={() => setShowCompleteDispatchModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
            </div>
            <form onSubmit={handleCompleteDispatchSubmit} className="space-y-4 text-xs">
              <div className="bg-indigo-50/70 p-3 rounded-lg border border-indigo-100 dark:bg-slate-800 dark:border-slate-700 space-y-1">
                <p className="font-semibold text-indigo-900 dark:text-indigo-300">Dispatch: {dispatch.dispatchNumber || dispatchId}</p>
                <p className="text-slate-600 dark:text-slate-400">Order ID: <b className="text-slate-900 dark:text-slate-100">{dispatch.orderId}</b> · Qty: <b className="text-slate-900 dark:text-slate-100">{dispatch.dispatchQty}</b></p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transporter Name</label>
                <input
                  type="text"
                  placeholder="e.g. V-Trans / Blue Dart"
                  value={dispatchForm.transporter}
                  onChange={(e) => setDispatchForm((prev) => ({ ...prev, transporter: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transport Pay By</label>
                  <select
                    value={dispatchForm.transportPayBy}
                    onChange={(e) => setDispatchForm((prev) => ({ ...prev, transportPayBy: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                  >
                    <option value="">Select...</option>
                    {TRANSPORT_PAY_BY_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transport Amount (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="e.g. 500"
                    value={dispatchForm.transportAmount}
                    onChange={(e) => setDispatchForm((prev) => ({ ...prev, transportAmount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">LR Number / Waybill</label>
                <input
                  type="text"
                  placeholder="e.g. LR-987654"
                  value={dispatchForm.lrNumber}
                  onChange={(e) => setDispatchForm((prev) => ({ ...prev, lrNumber: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Vehicle Number</label>
                <input
                  type="text"
                  placeholder="e.g. MH-04-AB-1234"
                  value={dispatchForm.vehicleNumber}
                  onChange={(e) => setDispatchForm((prev) => ({ ...prev, vehicleNumber: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Dispatch Address</label>
                <textarea
                  rows={2}
                  placeholder="Destination delivery address"
                  value={dispatchForm.dispatchAddress}
                  onChange={(e) => setDispatchForm((prev) => ({ ...prev, dispatchAddress: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Remark</label>
                <input
                  type="text"
                  placeholder="Optional remark"
                  value={dispatchForm.remark}
                  onChange={(e) => setDispatchForm((prev) => ({ ...prev, remark: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCompleteDispatchModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {actionLoading ? 'Completing...' : 'Complete & Move to Delivery'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
