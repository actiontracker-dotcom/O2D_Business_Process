'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft, RefreshCw, AlertCircle, Eye, Package, FileText, CheckCircle2,
  XCircle, Truck, PackageCheck, CreditCard, ClipboardList, ShieldAlert, Plus, Pencil, Trash2, FileDown
} from 'lucide-react';
import { generateInvoicePdf } from '@/lib/pdf/generateInvoicePdf';
import { TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { useAppShell } from '@/components/layout/AppShell';
import {
  LIFECYCLE, LIFECYCLE_BADGE_CLASS, normalizeLifecycle, moduleCanAct, isTerminal, INVOICEABLE_STATUSES
} from '@/lib/orders/orderLifecycle';
import TrackerTimeline from './TrackerTimeline';

const FULFILLMENT_BADGE = {
  'Full Stock': 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'Partial Stock': 'bg-amber-50 text-amber-700 ring-amber-200',
  'Material Required': 'bg-rose-50 text-rose-700 ring-rose-200',
  Pending: 'bg-slate-50 text-slate-600 ring-slate-200',
};

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

function fulfillmentBadgeClass(type) {
  return FULFILLMENT_BADGE[type] || 'bg-slate-50 text-slate-600 ring-slate-200';
}

export default function OrderDetailPageClient({ orderId, titlePrefix = 'Order Details' }) {
  const router = useRouter();
  const { role } = useSession();
  const { setTitle } = useAppShell();

  const [orderDetail, setOrderDetail] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [customerData, setCustomerData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (orderDetail?.order?.customerName) {
      setTitle(`${titlePrefix}: ${orderDetail.order.customerName}`);
    }
  }, [orderDetail?.order?.customerName, titlePrefix, setTitle]);

  // Workflow actions state
  const [actionLoading, setActionLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');

  const loadAllData = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError(null);
    try {
      const [detailRes, timelineRes] = await Promise.all([
        fetch(`/api/orders/${orderId}`),
        fetch(`/api/orders/${orderId}/timeline`).catch(() => null),
      ]);

      const detailJson = await detailRes.json();
      if (!detailRes.ok) throw new Error(detailJson.error || 'Failed to load order details');

      setOrderDetail(detailJson.data);

      if (timelineRes && timelineRes.ok) {
        const timelineJson = await timelineRes.json();
        setTimeline(timelineJson.data);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  // Back button handler with state restoration
  const handleBack = () => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/orders');
    }
  };

  const handleCancelOrder = async () => {
    if (!window.confirm(`Are you sure you want to cancel Order ${orderId}?`)) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to cancel order');
      setActionMessage('Order cancelled successfully.');
      loadAllData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCreateInvoice = async () => {
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create invoice');
      setActionMessage(`Invoice ${json.invoiceNumber || json.invoiceId} created successfully.`);
      loadAllData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCreateMR = async () => {
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch('/api/material-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create material request');
      setActionMessage(`Material Request ${json.mrId} created successfully.`);
      loadAllData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const order = orderDetail?.order;
  const items = orderDetail?.items || [];
  const summary = orderDetail?.summary;
  const invoice = orderDetail?.invoice;
  const materialRequest = orderDetail?.materialRequest;

  const currentStatus = normalizeLifecycle(order?.orderStatus || '');
  const isCancelled = currentStatus === LIFECYCLE.CANCELLED;
  const isDelivered = currentStatus === LIFECYCLE.DELIVERED || currentStatus === LIFECYCLE.CLOSED;

  const handleDownloadPdf = () => {
    if (!invoice) return;
    generateInvoicePdf(invoice, order || {}, items || []);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Section: Back Button & Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
          >
            <ArrowLeft size={16} /> Back to Orders
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">
                Order: {order?.orderNumber || order?.customerPoNo || orderId}
              </h1>
              {order && (
                <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', statusBadgeClass(order.orderStatus))}>
                  {order.orderStatus}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Customer: <span className="font-medium text-slate-800">{order?.customerName || '—'}</span> ·
              Order Date: <span className="font-medium text-slate-800">{formatDisplayDate(order?.orderDate) || '—'}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">

          {!isCancelled && !isDelivered && (
            <button
              type="button"
              onClick={handleCancelOrder}
              disabled={actionLoading}
              className="flex items-center gap-1.5 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 shadow-sm hover:bg-rose-100 disabled:opacity-50"
            >
              <XCircle size={14} /> Cancel Order
            </button>
          )}
        </div>
      </div>

      {/* Action Messages */}
      {actionMessage && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs font-medium text-emerald-800 flex items-center justify-between">
          <span>{actionMessage}</span>
          <button type="button" onClick={() => setActionMessage('')}><XCircle size={14} /></button>
        </div>
      )}
      {actionError && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs font-medium text-rose-800 flex items-center justify-between">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError('')}><XCircle size={14} /></button>
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800">
          <AlertCircle size={24} className="mx-auto mb-2 text-rose-600" />
          <p className="font-semibold">{error}</p>
          <button
            type="button"
            onClick={loadAllData}
            className="mt-3 rounded-lg bg-white border border-rose-200 px-4 py-1.5 text-xs font-medium text-rose-700 shadow-sm hover:bg-rose-100"
          >
            Retry
          </button>
        </div>
      ) : order ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main Content Area (2 cols) */}
          <div className="lg:col-span-2 space-y-6">
            {/* Financials & Overview Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div>
                <p className="text-[11px] font-medium text-slate-500">Order Value</p>
                <p className="text-sm font-bold text-slate-900">{formatCurrency(order.orderValue)}</p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500">GST Amount</p>
                <p className="text-sm font-bold text-slate-900">{formatCurrency(order.gstAmount)}</p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500">Total Amount</p>
                <p className="text-sm font-bold text-blue-700">{formatCurrency(order.totalOrderAmount)}</p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500">Quotation No</p>
                <p className="text-sm font-bold text-slate-800 font-mono">{order.quotationNo || '—'}</p>
              </div>
            </div>

            {/* Customer & Company Details */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Customer & Company Details</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs">
                <div>
                  <p className="text-slate-500">Customer Name</p>
                  <p className="font-semibold text-slate-900">{order.customerName || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Division / Company</p>
                  <p className="font-semibold text-slate-900">{order.division || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Sales Person / Assigned To</p>
                  <p className="font-medium text-slate-800">{order.salesPerson || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Source of Enquiry</p>
                  <p className="font-medium text-slate-800">{order.sourceOfEnquiry || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Payment Terms</p>
                  <p className="font-medium text-slate-800">{order.paymentTerms || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Terms of Delivery</p>
                  <p className="font-medium text-slate-800">{order.termsOfDelivery || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Expected Delivery Date</p>
                  <p className="font-medium text-slate-800">{formatDisplayDate(order.expectedDeliveryDate) || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Order Remark</p>
                  <p className="font-medium text-slate-800">{order.orderRemark || '—'}</p>
                </div>
              </div>
            </div>

            {/* Order Items Table */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">Order Items ({items.length})</h2>
                {summary && (
                  <div className="flex items-center gap-3 text-xs">
                    <span className="text-slate-500">Req: <b className="text-slate-900">{summary.totalRequired}</b></span>
                    <span className="text-emerald-700">Avail: <b className="text-emerald-700">{summary.totalAvailable}</b></span>
                    <span className="text-rose-700">Short: <b className="text-rose-700">{summary.totalShort}</b></span>
                  </div>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5">Part No</th>
                      <th className="px-4 py-2.5">Description</th>
                      <th className="px-4 py-2.5 text-right">Req Qty</th>
                      <th className="px-4 py-2.5 text-right">Avail Qty</th>
                      <th className="px-4 py-2.5 text-right">Short Qty</th>
                      <th className="px-4 py-2.5">Fulfillment</th>
                      <th className="px-4 py-2.5 text-right">Total Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {items.map((item) => (
                      <tr key={item.orderItemId || item.partNo}>
                        <td className="px-4 py-2.5 font-mono font-medium text-slate-900">{item.partNo}</td>
                        <td className="px-4 py-2.5 max-w-[200px] truncate">{item.description || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-semibold">{item.requiredQty || item.orderedQty}</td>
                        <td className="px-4 py-2.5 text-right font-medium text-emerald-700">{item.availableQty || 0}</td>
                        <td className="px-4 py-2.5 text-right font-medium text-rose-700">{item.shortQty || 0}</td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset', fulfillmentBadgeClass(item.fulfillmentType))}>
                            {item.fulfillmentType || 'Pending'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-slate-900">{formatCurrency(item.totalAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Workflow Action Buttons */}
            {!isCancelled && !isDelivered && (
              <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-blue-900">Available Workflow Actions</p>
                  <p className="text-[11px] text-blue-700">Trigger next step based on stock availability and lifecycle state.</p>
                </div>
                <div className="flex items-center gap-2">
                  {summary?.hasShortage && !materialRequest && (
                    <button
                      type="button"
                      onClick={handleCreateMR}
                      disabled={actionLoading}
                      className="rounded-lg bg-purple-600 text-white px-3.5 py-1.5 text-xs font-semibold shadow-sm hover:bg-purple-700 disabled:opacity-50"
                    >
                      Create Material Request
                    </button>
                  )}
                  {INVOICEABLE_STATUSES.has(currentStatus) && !invoice && (
                    <button
                      type="button"
                      onClick={handleCreateInvoice}
                      disabled={actionLoading}
                      className="rounded-lg bg-blue-600 text-white px-3.5 py-1.5 text-xs font-semibold shadow-sm hover:bg-blue-700 disabled:opacity-50"
                    >
                      Create Invoice
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Dedicated Material Request History Section */}
            {materialRequest && (
              <div className="rounded-xl border border-purple-200 bg-white p-5 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-purple-100 pb-3">
                  <div className="flex items-center gap-2">
                    <ClipboardList size={18} className="text-purple-600" />
                    <h2 className="text-sm font-bold text-slate-900">Material Request History</h2>
                  </div>
                  <span className={cn(
                    'inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
                    materialRequest.status === 'Completed' && 'bg-emerald-50 text-emerald-700 ring-emerald-200',
                    materialRequest.status === 'Arranged' && 'bg-purple-50 text-purple-700 ring-purple-200',
                    materialRequest.status === 'Partially Arranged' && 'bg-blue-50 text-blue-700 ring-blue-200',
                    materialRequest.status === 'Pending' && 'bg-amber-50 text-amber-700 ring-amber-200',
                    materialRequest.status === 'Cancelled' && 'bg-rose-50 text-rose-700 ring-rose-200'
                  )}>
                    {materialRequest.status || 'Not Recorded'}
                  </span>
                </div>

                {/* Metadata Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-purple-50/50 p-3 rounded-lg border border-purple-100">
                  <div>
                    <span className="text-slate-500 block">MR ID</span>
                    <span className="font-bold text-purple-900 font-mono">{materialRequest.mrId || 'Not Recorded'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Creation Date</span>
                    <span className="font-semibold text-slate-800">{formatDisplayDate(materialRequest.requestDate) || 'Not Recorded'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Requested By</span>
                    <span className="font-semibold text-slate-800">{materialRequest.requestedBy || 'Not Recorded'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Completion Date</span>
                    <span className="font-semibold text-emerald-700">{formatDisplayDate(materialRequest.completedDate) || 'Not Recorded'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Moved to Processing By</span>
                    <span className="font-semibold text-slate-800">{materialRequest.completedBy || 'Not Recorded'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Initial Shortage Qty</span>
                    <span className="font-bold text-rose-700">{materialRequest.shortQty !== undefined ? materialRequest.shortQty : 'Not Recorded'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Department</span>
                    <span className="font-medium text-slate-800">{materialRequest.department || 'Not Recorded'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Priority</span>
                    <span className="font-medium text-slate-800">{materialRequest.priority || 'Not Recorded'}</span>
                  </div>
                </div>

                {/* Item-level arrangement progress table */}
                {materialRequest.items && materialRequest.items.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-slate-800">Requested Items & Arrangement Progress</h3>
                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2">Part No</th>
                            <th className="px-3 py-2">Description</th>
                            <th className="px-3 py-2 text-right">Required</th>
                            <th className="px-3 py-2 text-right">Initial Avail</th>
                            <th className="px-3 py-2 text-right">Initial Short</th>
                            <th className="px-3 py-2 text-right">Arranged</th>
                            <th className="px-3 py-2 text-right">Remaining</th>
                            <th className="px-3 py-2">Status</th>
                            <th className="px-3 py-2">Remark</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {materialRequest.items.map((item, idx) => (
                            <tr key={item.orderItemId || item.partNo || idx}>
                              <td className="px-3 py-2 font-mono font-bold text-slate-900">{item.partNo || 'Not Recorded'}</td>
                              <td className="px-3 py-2 max-w-[150px] truncate text-slate-600">{item.description || 'Not Recorded'}</td>
                              <td className="px-3 py-2 text-right font-medium">{item.requiredQty ?? 'Not Recorded'}</td>
                              <td className="px-3 py-2 text-right text-emerald-700 font-medium">{item.availableQty ?? 'Not Recorded'}</td>
                              <td className="px-3 py-2 text-right font-semibold text-rose-700">{item.shortQty ?? 'Not Recorded'}</td>
                              <td className="px-3 py-2 text-right font-bold text-indigo-700">{item.arrangedQty ?? 0}</td>
                              <td className="px-3 py-2 text-right font-bold text-slate-700">{item.remainingQty ?? 0}</td>
                              <td className="px-3 py-2">
                                <span className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium bg-slate-100 text-slate-700">
                                  {item.itemArrangementStatus || 'Pending'}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-slate-500 italic max-w-[150px] truncate">{item.arrangementRemark || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Procurement & Shipment History */}
                <div className="space-y-2 pt-1">
                  <h3 className="text-xs font-bold text-slate-800">Procurement & Tracking Record</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
                    <div>
                      <span className="text-slate-500 block">Arranging From</span>
                      <span className="font-medium text-slate-900">{materialRequest.arrangingFrom || 'Not Recorded'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Arrangement Order No</span>
                      <span className="font-mono font-medium text-slate-900">{materialRequest.arrangementOrderNumber || 'Not Recorded'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Arrangement Order Date</span>
                      <span className="font-medium text-slate-900">{formatDisplayDate(materialRequest.arrangementOrderDate) || 'Not Recorded'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Delivery Under</span>
                      <span className="font-medium text-slate-900">{materialRequest.deliveryUnder || 'Not Recorded'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Tracking ID</span>
                      <span className="font-mono font-medium text-slate-900">{materialRequest.trackingId || 'Not Recorded'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Estimated Time Arrival (ETA)</span>
                      <span className="font-medium text-slate-900">{formatDisplayDate(materialRequest.estimatedTimeArrival) || 'Not Recorded'}</span>
                    </div>
                    <div className="sm:col-span-3 border-t border-slate-200 pt-2 mt-1">
                      <span className="text-slate-500 block">Actual Material Receipt Date</span>
                      <span className="font-semibold text-slate-900">
                        {formatDisplayDate(materialRequest.materialReceivedDate) || formatDisplayDate(materialRequest.completedDate) || 'Not Recorded'}
                      </span>
                    </div>
                    {materialRequest.adminRemark && (
                      <div className="sm:col-span-3">
                        <span className="text-slate-500 block">Admin Remarks</span>
                        <p className="text-slate-700 italic">{materialRequest.adminRemark}</p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Side Column (1 col): Related Documents + Timeline */}
          <div className="space-y-6">
            {/* Related Documents Cards */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Related Module Documents</h2>

              <div className="space-y-2.5 text-xs">
                {/* Material Request */}
                <div className="p-3 rounded-lg border border-slate-100 bg-slate-50 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 flex items-center gap-1.5"><ClipboardList size={14} className="text-purple-600" /> Material Request</span>
                    <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full', materialRequest ? 'bg-purple-100 text-purple-800' : 'bg-slate-200 text-slate-600')}>
                      {materialRequest ? materialRequest.status : 'None'}
                    </span>
                  </div>
                  {materialRequest ? (
                    <p className="text-slate-600 font-mono text-[11px]">MR ID: {materialRequest.mrId} · Shortage: {materialRequest.shortQty}</p>
                  ) : (
                    <p className="text-slate-400 italic">No Material Request created</p>
                  )}
                </div>

                {/* Invoice */}
                <div className="p-3 rounded-lg border border-slate-100 bg-slate-50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 flex items-center gap-1.5"><FileText size={14} className="text-blue-600" /> Invoice</span>
                    <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full', invoice ? 'bg-blue-100 text-blue-800' : 'bg-slate-200 text-slate-600')}>
                      {invoice ? (invoice.invoiceStatus || 'Generated') : 'None'}
                    </span>
                  </div>
                  {invoice ? (
                    <div className="space-y-2 pt-0.5">
                      <p className="text-slate-600 font-mono text-[11px]">No: {invoice.invoiceNumber || invoice.invoiceId} · Amt: {formatCurrency(invoice.totalInvoiceAmount)}</p>
                      <button
                        type="button"
                        onClick={handleDownloadPdf}
                        className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
                      >
                        <FileDown size={14} /> Download Invoice PDF
                      </button>
                    </div>
                  ) : (
                    <p className="text-slate-400 italic">No Invoice generated</p>
                  )}
                </div>
              </div>
            </div>

            {/* Complete Order Timeline */}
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
