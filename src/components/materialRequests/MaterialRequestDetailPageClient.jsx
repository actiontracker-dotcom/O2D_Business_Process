'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft, AlertCircle, CheckCircle2, Clock,
  Truck, ShieldCheck, ClipboardList, Package, Layers, Info,
  AlertTriangle, Building2
} from 'lucide-react';
import { TableSkeleton } from '@/components/ui/States';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';
import { useAppShell } from '@/components/layout/AppShell';

export default function MaterialRequestDetailPageClient({ mrId, titlePrefix = 'Material Request Details' }) {
  const router = useRouter();
  const { setTitle } = useAppShell();
  const [mrDetail, setMrDetail] = useState(null);

  useEffect(() => {
    if (mrDetail?.customerName) {
      setTitle(`${titlePrefix}: ${mrDetail.customerName}`);
    }
  }, [mrDetail?.customerName, titlePrefix, setTitle]);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submittingOtc, setSubmittingOtc] = useState(false);
  const [error, setError] = useState(null);
  const [submitError, setSubmitError] = useState('');
  const [shortageError, setShortageError] = useState(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [successMsg, setSuccessMsg] = useState('Order status updated to Order to Company successfully!');

  // Form State
  const [form, setForm] = useState({
    requiredByDate: '',
    department: 'Orders',
    requestType: 'Purchase',
    priority: 'Normal',
    adminStatus: 'Pending',
    adminRemark: '',
    approvalDate: '',
    status: 'Pending',
    arrangingFrom: '',
    arrangementOrderNumber: '',
    arrangementOrderDate: '',
    deliveryUnder: '',
    trackingId: '',
    estimatedTimeArrival: '',
    detailsCompleted: true,
  });

  // Item-level arrangement state: { [orderItemId]: { arrangedQty: number, remark: string } }
  const [itemArrangements, setItemArrangements] = useState({});

  const loadData = useCallback(async () => {
    if (!mrId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/material-requests/${mrId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Material Request details');

      const data = json.data;
      setMrDetail(data);

      const isPrefill =
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('prefill') === '1';

      // Populate Form State (prefill relevant order details)
      setForm({
        requiredByDate: data.requiredByDate || data.order?.expectedDeliveryDate || '',
        department: data.department || data.order?.division || 'Orders',
        requestType: data.requestType || data.procurementType || 'Purchase',
        priority: data.priority || data.order?.priority || 'Normal',
        adminStatus: data.adminStatus || 'Pending',
        adminRemark: data.adminRemark || '',
        approvalDate: data.approvalDate || '',
        status: data.status || 'Pending',
        arrangingFrom: data.arrangingFrom || '',
        arrangementOrderNumber: data.arrangementOrderNumber || '',
        arrangementOrderDate: data.arrangementOrderDate || '',
        deliveryUnder: data.deliveryUnder || '',
        trackingId: data.trackingId || '',
        estimatedTimeArrival: data.estimatedTimeArrival || '',
        detailsCompleted: data.detailsCompleted ?? true,
      });

      // Populate Item Arrangements (prefill Material Required shortage quantities on ?prefill=1)
      const initialArrangements = {};
      if (data.items && data.items.length > 0) {
        data.items.forEach((item) => {
          const key = item.orderItemId || item.partNo;
          const isShort = (item.shortQty || 0) > 0;
          const savedArranged = item.arrangedQty || 0;
          initialArrangements[key] = {
            arrangedQty:
              isPrefill && isShort && savedArranged === 0
                ? item.shortQty
                : savedArranged,
            remark: item.arrangementRemark || '',
          };
        });
      }
      setItemArrangements(initialArrangements);

      // Load Order Timeline
      if (data?.orderId) {
        const timelineRes = await fetch(`/api/orders/${data.orderId}/timeline`).catch(() => null);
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

  const handleFormChange = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleItemArrangementChange = (itemKey, field, val) => {
    setItemArrangements((prev) => {
      const current = prev[itemKey] || { arrangedQty: 0, remark: '' };
      return {
        ...prev,
        [itemKey]: {
          ...current,
          [field]: field === 'arrangedQty' ? Math.max(0, Number(val) || 0) : val,
        },
      };
    });
  };

  const handleQuickArranged = (itemKey, maxShortQty) => {
    handleItemArrangementChange(itemKey, 'arrangedQty', maxShortQty);
  };

  const handleOrderToCompany = async (e) => {
    if (e) e.preventDefault();
    if (submittingOtc || loading) return;

    setSaveSuccess(false);
    setSubmitError('');
    setShortageError(null);

    const hasVendor = Boolean(String(form.arrangingFrom || '').trim());
    const hasPo = Boolean(String(form.arrangementOrderNumber || '').trim());
    const hasArrangedItem = Object.values(itemArrangements || {}).some(
      (entry) => Number(entry?.arrangedQty || 0) > 0
    );

    if (!hasVendor && !hasPo && !hasArrangedItem) {
      setSubmitError('Please enter required procurement information (Vendor / Company Name, PO Number, or arranged item quantity) before initiating Order to Company.');
      return;
    }

    setSubmittingOtc(true);
    try {
      const payload = {
        action: 'order-to-company',
        updates: {
          'Required By Date': form.requiredByDate,
          Department: form.department,
          'Request Type': form.requestType,
          Priority: form.priority,
          'Admin Status': form.adminStatus,
          'Admin Remark': form.adminRemark,
          'Approval Date': form.approvalDate,
          Status: form.status,
          'Arranging From': form.arrangingFrom,
          'Arrangement Order Number': form.arrangementOrderNumber,
          'Arrangement Order Date': form.arrangementOrderDate,
          'Delivery Under': form.deliveryUnder,
          'Tracking ID': form.trackingId,
          'Estimated Time Arrival': form.estimatedTimeArrival,
          'Details Completed': 'Yes',
          itemArrangements,
        },
      };

      const res = await fetch(`/api/material-requests/${mrId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to update Order to Company.');
      }

      setSuccessMsg(json.message || 'Order status updated to Order to Company successfully!');
      setSaveSuccess(true);
      await loadData();
    } catch (err) {
      setSubmitError(err.message || 'Failed to update Order to Company.');
    } finally {
      setSubmittingOtc(false);
    }
  };

  const handleBack = () => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/orders/material-requests');
    }
  };

  const currentStatus = mrDetail?.status || 'Pending';
  const orderLifecycle = mrDetail?.orderLifecycle || 'Material Required';

  return (
    <div className="space-y-6 pb-16">
      {/* Top Navigation & Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 transition-colors"
          >
            <ArrowLeft size={16} /> Back
          </button>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold text-slate-900">{mrDetail?.customerName || '—'}</h1>
              <span className={cn(
                'inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
                (currentStatus === 'Completed' || currentStatus === 'Available') && 'bg-emerald-50 text-emerald-700 ring-emerald-200',
                currentStatus === 'Partially Available' && 'bg-cyan-50 text-cyan-700 ring-cyan-200',
                currentStatus === 'Arranged' && 'bg-purple-50 text-purple-700 ring-purple-200',
                currentStatus === 'Partially Arranged' && 'bg-blue-50 text-blue-700 ring-blue-200',
                currentStatus === 'Pending' && 'bg-amber-50 text-amber-700 ring-amber-200',
                currentStatus === 'Cancelled' && 'bg-rose-50 text-rose-700 ring-rose-200'
              )}>
                {currentStatus}
              </span>
              {orderLifecycle && (
                <span className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset bg-slate-100 text-slate-700 ring-slate-200">
                  Order: {orderLifecycle}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Success Notification Banner */}
      {saveSuccess && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-800 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={18} className="text-emerald-600" />
            <span className="font-semibold">{successMsg}</span>
          </div>
        </div>
      )}

      {/* Submission Error Banner */}
      {submitError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800 text-xs flex items-center gap-2">
          <AlertCircle size={18} className="text-rose-600 shrink-0" />
          <span className="font-semibold">{submitError}</span>
        </div>
      )}

      {/* Shortage Error Card when Move to Processing is denied */}
      {shortageError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-rose-900 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={20} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-xs font-bold text-rose-900">{shortageError.message}</h3>
              <p className="text-[11px] text-rose-700 mt-0.5">
                Physical inventory verification confirmed remaining stock shortages for the following item(s):
              </p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-rose-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-rose-100/60 text-rose-900 text-[11px] font-bold border-b border-rose-200">
                <tr>
                  <th className="px-3 py-2">Part No</th>
                  <th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2 text-left">Required</th>
                  <th className="px-3 py-2 text-left">Available</th>
                  <th className="px-3 py-2 text-left">Remaining Shortage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rose-100 text-slate-800">
                {shortageError.shortItems.map((si, idx) => (
                  <tr key={si.partNo || idx}>
                    <td className="px-3 py-2 font-mono font-bold">{si.partNo}</td>
                    <td className="px-3 py-2 text-slate-600">{si.description || '—'}</td>
                    <td className="px-3 py-2 text-left font-medium">{si.requiredQty}</td>
                    <td className="px-3 py-2 text-left text-emerald-700 font-medium">{si.availableQty}</td>
                    <td className="px-3 py-2 text-left font-bold text-rose-700">{si.shortQty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800">
          <AlertCircle size={24} className="mx-auto mb-2 text-rose-600" />
          <p className="font-semibold">{error}</p>
          <button type="button" onClick={loadData} className="mt-3 rounded-lg bg-white border border-rose-200 px-4 py-1.5 text-xs font-medium text-rose-700 shadow-sm">
            Retry
          </button>
        </div>
      ) : mrDetail ? (
        <form onSubmit={handleOrderToCompany} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">

            {/* 1. Overall Progress & Metrics Banner */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Layers size={18} className="text-indigo-600" />
                  <h2 className="text-sm font-bold text-slate-900">Arrangement Progress Summary</h2>
                </div>
                <div className="flex items-center gap-2 font-mono text-xs">
                  <span className="text-slate-500">Progress:</span>
                  <span className="font-bold text-indigo-700">{mrDetail.arrangementProgress || '0/0'} Items</span>
                  <span className="text-slate-400">({mrDetail.progressPercentage || 0}%)</span>
                </div>
              </div>

              {/* Progress Bar */}
              <div className="space-y-1.5">
                <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={cn(
                      'h-full transition-all duration-300',
                      (mrDetail.progressPercentage || 0) === 100 ? 'bg-emerald-500' : 'bg-indigo-600'
                    )}
                    style={{ width: `${mrDetail.progressPercentage || 0}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>Total Requested: <strong>{mrDetail.totalItems || 0}</strong></span>
                  <span>Fully Arranged: <strong className="text-emerald-700">{mrDetail.arrangedItems || 0}</strong></span>
                  <span>Partially Arranged: <strong className="text-blue-700">{mrDetail.partiallyArrangedItems || 0}</strong></span>
                  <span>Pending: <strong className="text-rose-600">{mrDetail.pendingItems || 0}</strong></span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-100">
                <div>
                  <span className="text-slate-500 block">Total Required</span>
                  <span className="font-bold text-slate-900">{mrDetail.requiredQty || 0}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Available Stock</span>
                  <span className="font-bold text-emerald-700">{mrDetail.availableQty || 0}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Initial Shortage</span>
                  <span className="font-bold text-rose-700">{mrDetail.shortQty || 0}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Request Date</span>
                  <span className="font-semibold text-slate-800">{formatDisplayDate(mrDetail.requestDate) || '—'}</span>
                </div>
              </div>

              {mrDetail.order && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-amber-50/50 p-3 rounded-lg border border-amber-100">
                  <div>
                    <span className="text-slate-500 block">Order ID</span>
                    <span className="font-mono font-bold text-amber-900">{mrDetail.order.orderId || mrDetail.orderId}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Order Number</span>
                    <span className="font-semibold text-slate-800">{mrDetail.order.orderNumber || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Division</span>
                    <span className="font-semibold text-slate-800">{mrDetail.order.division || mrDetail.department || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Sales Person</span>
                    <span className="font-semibold text-slate-800">{mrDetail.order.salesPerson || '—'}</span>
                  </div>
                </div>
              )}
            </div>

            {/* 2. Requested Items & Partial Arrangement Section */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden space-y-3">
              <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Package size={18} className="text-indigo-600" />
                  <h2 className="text-sm font-bold text-slate-900">Requested Items & Partial Arrangement</h2>
                </div>
                <span className="text-xs text-slate-500">Update arranged quantity per item</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2.5">Part No / Description</th>
                      <th className="px-3 py-2.5 text-left">Req</th>
                      <th className="px-3 py-2.5 text-left">Avail</th>
                      <th className="px-3 py-2.5 text-left">Short</th>
                      <th className="px-3 py-2.5 text-left w-32">Arranged Qty</th>
                      <th className="px-3 py-2.5 text-left">Remaining</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Arrangement Remark</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {mrDetail.items && mrDetail.items.length > 0 ? (
                      mrDetail.items.map((item) => {
                        const itemKey = item.orderItemId || item.partNo;
                        const currentArr = itemArrangements[itemKey] || { arrangedQty: 0, remark: '' };
                        const isShort = (item.shortQty || 0) > 0;
                        const targetQty = isShort ? item.shortQty : 0;
                        const arranged = isShort ? Math.max(0, Math.min(Number(currentArr.arrangedQty) || 0, targetQty)) : 0;
                        const remaining = isShort ? Math.max(0, targetQty - arranged) : 0;

                        let statusBadge = 'Available';
                        let badgeStyle = 'bg-emerald-50 text-emerald-700 ring-emerald-200';
                        if (isShort) {
                          if (arranged >= targetQty) {
                            statusBadge = 'Arranged';
                            badgeStyle = 'bg-emerald-50 text-emerald-700 ring-emerald-200';
                          } else if (arranged > 0 || (item.allocatedAvailableQty ?? item.reservedQty ?? 0) > 0) {
                            statusBadge = (item.allocatedAvailableQty ?? item.reservedQty ?? 0) > 0 && arranged === 0 ? 'Partially Available' : 'Partially Arranged';
                            badgeStyle = 'bg-blue-50 text-blue-700 ring-blue-200';
                          } else {
                            statusBadge = 'Pending';
                            badgeStyle = 'bg-amber-50 text-amber-700 ring-amber-200';
                          }
                        }

                        return (
                          <tr key={itemKey} className="hover:bg-slate-50/80">
                            <td className="px-3 py-3">
                              <p className="font-mono font-bold text-slate-900">{item.partNo}</p>
                              <p className="text-[11px] text-slate-500 truncate max-w-xs">{item.description || '—'}</p>
                            </td>
                            <td className="px-3 py-3 text-left font-medium">{item.requiredQty}</td>
                            <td className="px-3 py-3 text-left font-medium text-emerald-700">{item.allocatedAvailableQty ?? item.reservedQty ?? 0}</td>
                            <td className="px-3 py-3 text-left font-semibold text-rose-700">{item.shortQty}</td>
                            <td className="px-3 py-3">
                              {isShort ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    min="0"
                                    max={targetQty}
                                    value={currentArr.arrangedQty ?? 0}
                                    onChange={(e) => handleItemArrangementChange(itemKey, 'arrangedQty', e.target.value)}
                                    className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs font-bold text-slate-900 text-left focus:border-indigo-500 focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleQuickArranged(itemKey, targetQty)}
                                    title="Mark fully arranged"
                                    className="text-[10px] bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 border border-slate-200 px-1.5 py-1 rounded"
                                  >
                                    Full
                                  </button>
                                </div>
                              ) : (
                                <span className="text-slate-400 font-mono text-left block">—</span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-left font-semibold text-slate-700">
                              {remaining === 0 ? (
                                <span className="text-emerald-600 font-bold">0</span>
                              ) : (
                                <span className="text-rose-600">{remaining}</span>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset', badgeStyle)}>
                                {statusBadge}
                              </span>
                            </td>
                            <td className="px-3 py-3">
                              <input
                                type="text"
                                value={currentArr.remark || ''}
                                onChange={(e) => handleItemArrangementChange(itemKey, 'remark', e.target.value)}
                                placeholder="e.g. PO-101 sent / Vendor ref"
                                className="w-full rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
                              />
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={8} className="px-4 py-4 text-left text-slate-500">
                          No item records found for this Material Request.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 3. Procurement & Arrangement Details Section */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-2">
                <Truck size={16} className="text-indigo-600" /> Procurement & Shipment Tracking
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Arranging From / Vendor</label>
                  <input
                    type="text"
                    value={form.arrangingFrom}
                    onChange={(e) => handleFormChange('arrangingFrom', e.target.value)}
                    placeholder="e.g. Supplier Name / Branch Warehouse"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Arrangement Order Number (PO / Ref)</label>
                  <input
                    type="text"
                    value={form.arrangementOrderNumber}
                    onChange={(e) => handleFormChange('arrangementOrderNumber', e.target.value)}
                    placeholder="e.g. PO-2026-9901"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Arrangement Order Date</label>
                  <input
                    type="date"
                    value={form.arrangementOrderDate}
                    onChange={(e) => handleFormChange('arrangementOrderDate', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Delivery Under / Transporter</label>
                  <input
                    type="text"
                    value={form.deliveryUnder}
                    onChange={(e) => handleFormChange('deliveryUnder', e.target.value)}
                    placeholder="e.g. Logistics Partner / Transport Co."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tracking ID / LR Number</label>
                  <input
                    type="text"
                    value={form.trackingId}
                    onChange={(e) => handleFormChange('trackingId', e.target.value)}
                    placeholder="e.g. TRK-881920"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Estimated Time Arrival (ETA)</label>
                  <input
                    type="date"
                    value={form.estimatedTimeArrival}
                    onChange={(e) => handleFormChange('estimatedTimeArrival', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* 4. Admin Approval & Remarks Section */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-2">
                <ShieldCheck size={16} className="text-indigo-600" /> Admin Status & Remarks
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Department</label>
                  <input
                    type="text"
                    value={form.department}
                    onChange={(e) => handleFormChange('department', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Request Type</label>
                  <select
                    value={form.requestType}
                    onChange={(e) => handleFormChange('requestType', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none bg-white"
                  >
                    <option value="Purchase">Purchase</option>
                    <option value="Transfer">Transfer</option>
                    <option value="JobWork">JobWork</option>
                    <option value="Local Purchase">Local Purchase</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Priority</label>
                  <select
                    value={form.priority}
                    onChange={(e) => handleFormChange('priority', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none bg-white"
                  >
                    <option value="Low">Low</option>
                    <option value="Normal">Normal</option>
                    <option value="High">High</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Admin Approval Status</label>
                  <select
                    value={form.adminStatus}
                    onChange={(e) => handleFormChange('adminStatus', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none bg-white"
                  >
                    <option value="Pending">Pending</option>
                    <option value="Approved">Approved</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Rejected">Rejected</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Approval Date</label>
                  <input
                    type="date"
                    value={form.approvalDate}
                    onChange={(e) => handleFormChange('approvalDate', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Required By Date</label>
                  <input
                    type="date"
                    value={form.requiredByDate}
                    onChange={(e) => handleFormChange('requiredByDate', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Admin Remark / Notes</label>
                <textarea
                  rows={3}
                  value={form.adminRemark}
                  onChange={(e) => handleFormChange('adminRemark', e.target.value)}
                  placeholder="Enter procurement remarks or notes..."
                  className="w-full rounded-lg border border-slate-300 p-3 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>

            </div>

            {/* Bottom Action Bar: Single Order to Company Button */}
            <div className="flex flex-wrap items-center justify-end gap-4 pt-2 border-t border-slate-200">
              <button
                type="submit"
                disabled={submittingOtc || loading}
                className="flex items-center gap-2 rounded-lg bg-amber-600 px-6 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-amber-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Building2 size={16} /> {submittingOtc ? 'Updating Order to Company...' : 'Order to Company'}
              </button>
            </div>
          </div>

          {/* Right Column: Timeline & Info */}
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Order Lifecycle Timeline</h2>
              <TrackerTimeline timeline={timeline} layout="vertical" />
            </div>
          </div>
        </form>
      ) : null}
    </div>
  );
}
