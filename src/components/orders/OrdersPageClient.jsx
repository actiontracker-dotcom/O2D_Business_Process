'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, CheckCircle, AlertCircle, Loader2, Eye, Package, FileText, RotateCw, Truck } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS = ['All Orders', 'New', 'Processing', 'Material Required', 'Ready', 'Completed'];

const STATUS_BADGE = {
  New: 'bg-blue-50 text-blue-700 ring-blue-200',
  Processing: 'bg-amber-50 text-amber-700 ring-amber-200',
  'Material Required': 'bg-violet-50 text-violet-700 ring-violet-200',
  Ready: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Completed: 'bg-slate-100 text-slate-700 ring-slate-300',
};

const FULFILLMENT_BADGE = {
  'Full Stock': 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'Partial Stock': 'bg-amber-50 text-amber-700 ring-amber-200',
  'Material Required': 'bg-rose-50 text-rose-700 ring-rose-200',
  Pending: 'bg-slate-50 text-slate-600 ring-slate-200',
};

const ITEM_STATUS_BADGE = {
  Ready: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'Material Required': 'bg-rose-50 text-rose-700 ring-rose-200',
  Pending: 'bg-slate-50 text-slate-600 ring-slate-200',
};

const MR_STATUS_BADGE = {
  Pending: 'bg-amber-50 text-amber-700 ring-amber-200',
  Approved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Cancelled: 'bg-slate-100 text-slate-700 ring-slate-300',
};

function mrStatusBadgeClass(status) {
  return MR_STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

function statusBadgeClass(status) {
  return STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

function fulfillmentBadgeClass(type) {
  return FULFILLMENT_BADGE[type] || 'bg-slate-50 text-slate-600 ring-slate-200';
}

function itemStatusBadgeClass(status) {
  return ITEM_STATUS_BADGE[status] || 'bg-slate-50 text-slate-600 ring-slate-200';
}

export default function OrdersPageClient() {
  const [orders, setOrders] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All Orders');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [orderDetail, setOrderDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [checkingStock, setCheckingStock] = useState(false);
  const [stockCheckMessage, setStockCheckMessage] = useState('');
  const [recheckingStock, setRecheckingStock] = useState(false);
  const [recheckMessage, setRecheckMessage] = useState('');
  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const [invoiceMessage, setInvoiceMessage] = useState('');
  const [creatingDispatch, setCreatingDispatch] = useState(false);
  const [dispatchMessage, setDispatchMessage] = useState('');
  const [closingOrder, setClosingOrder] = useState(false);
  const [closureMessage, setClosureMessage] = useState('');
  const [closureEligibility, setClosureEligibility] = useState(null);
  const [checkingClosure, setCheckingClosure] = useState(false);
  const [itemMRs, setItemMRs] = useState({});
  const [creatingMR, setCreatingMR] = useState({});

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/orders');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load orders');
      setOrders(json.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadItemMRs = useCallback(async (orderId) => {
    try {
      const res = await fetch('/api/material-requests');
      const json = await res.json();
      if (!res.ok) return;
      const mrs = json.data || [];
      const mrsByItem = {};
      mrs.filter((mr) => mr.orderId === orderId).forEach((mr) => {
        if (mr.requestStatus !== 'Cancelled') {
          mrsByItem[mr.orderItemId] = mr;
        }
      });
      setItemMRs(mrsByItem);
    } catch (err) {
      console.error('Failed to load material requests:', err);
    }
  }, []);

  const loadOrderDetail = useCallback(async (orderId) => {
    setDetailLoading(true);
    setStockCheckMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load order details');
      setOrderDetail(json.data);
      setSelectedOrder(orderId);
      await loadItemMRs(orderId);
    } catch (err) {
      setError(err.message);
      setSelectedOrder(null);
      setOrderDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, [loadItemMRs]);

  const runSync = useCallback(async () => {
    setSyncing(true);
    setSyncMessage('');
    try {
      const res = await fetch('/api/orders/sync', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 401) return;
        throw new Error(json.error || 'Sync failed');
      }
      if (json.ordersCreated > 0) {
        setSyncMessage(`Created ${json.ordersCreated} order(s) and ${json.itemsCreated} item(s) from Customers (Order Status = Won).`);
      } else if (json.skipped > 0) {
        setSyncMessage(`${json.skipped} order(s) already exist — nothing new created.`);
      } else {
        setSyncMessage('No orders match "Won" in Customers right now.');
      }
    } catch (err) {
      setSyncMessage(`Sync note: ${err.message}`);
    } finally {
      setSyncing(false);
      await loadOrders();
    }
  }, [loadOrders]);

  const handleCheckStock = useCallback(async (orderId) => {
    setCheckingStock(true);
    setStockCheckMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}/check-stock`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Stock check failed');
      
      const msg = `Checked ${json.itemsChecked} item(s), updated ${json.itemsUpdated}. Order stage: ${json.newStage}`;
      setStockCheckMessage(msg);
      
      await loadOrderDetail(orderId);
    } catch (err) {
      setStockCheckMessage(`Error: ${err.message}`);
    } finally {
      setCheckingStock(false);
    }
  }, [loadOrderDetail]);

  const handleRecheckStock = useCallback(async (orderId) => {
    setRecheckingStock(true);
    setRecheckMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}/recheck-stock`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Re-check failed');
      
      const msg = `Re-checked ${json.itemsChecked} item(s), updated ${json.itemsUpdated}. Stage: ${json.newStage}`;
      setRecheckMessage(msg);
      
      await loadOrderDetail(orderId);
    } catch (err) {
      setRecheckMessage(`Error: ${err.message}`);
    } finally {
      setRecheckingStock(false);
    }
  }, [loadOrderDetail]);

  const handleCreateMR = useCallback(async (orderId, orderItemId) => {
    if (!window.confirm('Create a Material Request for this shortage item?')) {
      return;
    }
    setCreatingMR((prev) => ({ ...prev, [orderItemId]: true }));
    try {
      const res = await fetch('/api/material-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, orderItemId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create Material Request');
      
      await loadItemMRs(orderId);
    } catch (err) {
      alert(err.message);
    } finally {
      setCreatingMR((prev) => ({ ...prev, [orderItemId]: false }));
    }
  }, [loadItemMRs]);

  const handleCreateInvoice = useCallback(async (orderId) => {
    if (!window.confirm('Create an invoice for this order?')) {
      return;
    }
    setCreatingInvoice(true);
    setInvoiceMessage('');
    try {
      const res = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.existingInvoiceId) {
          setInvoiceMessage(`Invoice already exists: ${json.existingInvoiceNumber || json.existingInvoiceId}`);
        } else {
          throw new Error(json.error || 'Failed to create invoice');
        }
      } else {
        setInvoiceMessage(`Invoice created: ${json.invoiceNumber}`);
        await loadOrderDetail(orderId);
      }
    } catch (err) {
      setInvoiceMessage(`Error: ${err.message}`);
    } finally {
      setCreatingInvoice(false);
    }
  }, [loadOrderDetail]);

  const handleCreateDispatch = useCallback(async (orderId, invoiceId) => {
    if (!window.confirm('Create a dispatch for this order?')) {
      return;
    }
    setCreatingDispatch(true);
    setDispatchMessage('');
    try {
      const totalQty = orderDetail?.items?.reduce((sum, item) => sum + (item.orderedQty || item.requiredQty || 0), 0) || 1;
      const res = await fetch('/api/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, invoiceId, dispatchQty: totalQty }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to create dispatch');
      }
      setDispatchMessage(`Dispatch created: ${json.dispatchId}`);
      await loadOrderDetail(orderId);
    } catch (err) {
      setDispatchMessage(`Error: ${err.message}`);
    } finally {
      setCreatingDispatch(false);
    }
  }, [loadOrderDetail, orderDetail]);

  const checkClosureEligibility = useCallback(async (orderId) => {
    setCheckingClosure(true);
    setClosureMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}/close`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to check eligibility');
      setClosureEligibility(json);
    } catch (err) {
      setClosureMessage(`Error: ${err.message}`);
      setClosureEligibility(null);
    } finally {
      setCheckingClosure(false);
    }
  }, []);

  const handleCloseOrder = useCallback(async (orderId) => {
    if (!window.confirm('Are you sure you want to close this order? This action cannot be undone.')) {
      return;
    }
    setClosingOrder(true);
    setClosureMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to close order');
      setClosureMessage(`Order closed successfully`);
      setClosureEligibility(null);
      await loadOrderDetail(orderId);
    } catch (err) {
      setClosureMessage(`Error: ${err.message}`);
    } finally {
      setClosingOrder(false);
    }
  }, [loadOrderDetail]);

  const closeDetail = useCallback(() => {
    setSelectedOrder(null);
    setOrderDetail(null);
    setStockCheckMessage('');
    setRecheckMessage('');
    setInvoiceMessage('');
    setDispatchMessage('');
    setClosureMessage('');
    setClosureEligibility(null);
    setItemMRs({});
  }, []);

  useEffect(() => {
    runSync();
  }, [runSync]);

  const visibleOrders = useMemo(() => {
    if (!orders) return [];
    if (activeTab === 'All Orders') return orders;
    return orders.filter((o) => (o.orderStatus || '').toLowerCase() === activeTab.toLowerCase());
  }, [orders, activeTab]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                activeTab === tab
                  ? 'bg-navy-900 text-white'
                  : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50'
              )}
            >
              {tab}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={runSync}
          disabled={syncing}
          className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
        >
          <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
          Sync from Customers (Won)
        </button>
      </div>

      {syncMessage && (
        <p className="rounded-lg bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700 ring-1 ring-inset ring-blue-200">
          {syncMessage}
        </p>
      )}

      {error ? (
        <ErrorState message={error} onRetry={loadOrders} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={9} />
        </div>
      ) : visibleOrders.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title={activeTab === 'All Orders' ? 'No orders yet' : `No orders in "${activeTab}"`}
            description="Orders are created automatically from Customers records with Order Status = Won."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Order ID</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Quotation No</th>
                <th className="px-4 py-3">Order Number</th>
                <th className="px-4 py-3">Order Date</th>
                <th className="px-4 py-3 text-right">Order Value</th>
                <th className="px-4 py-3 text-right">Total Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Expected Delivery</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleOrders.map((order) => (
                <tr key={order.orderId} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{order.orderId}</td>
                  <td className="px-4 py-3 text-slate-700">{order.customerName || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{order.quotationNo || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{order.orderNumber || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{order.orderDate ? formatDisplayDate(order.orderDate) : '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatCurrency(order.orderValue)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-800">{formatCurrency(order.totalOrderAmount)}</td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(order.orderStatus))}>
                      {order.orderStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{order.currentStage || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{order.priority || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {order.expectedDeliveryDate ? formatDisplayDate(order.expectedDeliveryDate) : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => loadOrderDetail(order.orderId)}
                        className="flex items-center gap-1 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
                        title="View details"
                      >
                        <Eye size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCheckStock(order.orderId)}
                        disabled={checkingStock}
                        className="flex items-center gap-1 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors disabled:opacity-50"
                        title="Check Stock"
                      >
                        {checkingStock ? <Loader2 size={14} className="animate-spin" /> : <Package size={14} />}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-500">
            {formatNumber(visibleOrders.length)} order(s)
          </p>
        </div>
      )}

      {/* Order Detail Modal */}
      {selectedOrder && orderDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Order: {orderDetail.order.orderId}</h3>
                <p className="text-sm text-slate-500">{orderDetail.order.customerName || '—'}</p>
              </div>
              <button
                type="button"
                onClick={closeDetail}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            {/* Order Info */}
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div>
                <p className="text-xs text-slate-500">Order Number</p>
                <p className="font-medium">{orderDetail.order.orderNumber || '—'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Quotation No</p>
                <p className="font-medium">{orderDetail.order.quotationNo || '—'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Status</p>
                <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(orderDetail.order.orderStatus))}>
                  {orderDetail.order.orderStatus}
                </span>
              </div>
              <div>
                <p className="text-xs text-slate-500">Stage</p>
                <span className="font-medium text-slate-700">{orderDetail.order.currentStage || '—'}</span>
              </div>
            </div>

            {/* Stock Summary */}
            <div className="px-6 py-4 border-b border-slate-200 bg-white grid grid-cols-2 md:grid-cols-5 gap-4 text-sm">
              <div className="text-center p-3 bg-slate-50 rounded-lg">
                <p className="text-xs text-slate-500">Total Required</p>
                <p className="text-xl font-bold text-slate-900">{formatNumber(orderDetail.summary.totalRequired)}</p>
              </div>
              <div className="text-center p-3 bg-emerald-50 rounded-lg">
                <p className="text-xs text-emerald-700">Available</p>
                <p className="text-xl font-bold text-emerald-900">{formatNumber(orderDetail.summary.totalAvailable)}</p>
              </div>
              <div className="text-center p-3 bg-blue-50 rounded-lg">
                <p className="text-xs text-blue-700">Reserved</p>
                <p className="text-xl font-bold text-blue-900">{formatNumber(orderDetail.summary.totalReserved)}</p>
              </div>
              <div className="text-center p-3 bg-rose-50 rounded-lg">
                <p className="text-xs text-rose-700">Short</p>
                <p className="text-xl font-bold text-rose-900">{formatNumber(orderDetail.summary.totalShort)}</p>
              </div>
              <div className="text-center p-3 rounded-lg" style={{ backgroundColor: orderDetail.summary.hasShortage ? '#fef2f2' : '#f0fdf4' }}>
                <p className="text-xs" style={{ color: orderDetail.summary.hasShortage ? '#b91c1c' : '#166534' }}>Stock Status</p>
                <p className="font-bold text-sm" style={{ color: orderDetail.summary.hasShortage ? '#b91c1c' : '#166534' }}>
                  {orderDetail.summary.hasShortage ? 'Material Required' : 'Full Stock'}
                </p>
              </div>
            </div>

            {/* Billing Action */}
            {!orderDetail.summary.hasShortage && orderDetail.items.length > 0 && (
              <div className="px-6 py-4 border-b border-slate-200 bg-emerald-50">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-emerald-800">All items are Ready for billing</p>
                    <p className="text-xs text-emerald-600">Order value: {formatCurrency(orderDetail.order.totalOrderAmount)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCreateInvoice(selectedOrder)}
                    disabled={creatingInvoice}
                    className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 transition-colors disabled:opacity-60"
                  >
                    {creatingInvoice ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        Creating...
                      </>
                    ) : (
                      <>
                        <FileText size={16} />
                        Create Invoice
                      </>
                    )}
                  </button>
                </div>
                {invoiceMessage && (
                  <p className={`mt-2 rounded-lg px-3 py-2 text-xs font-medium ${invoiceMessage.startsWith('Error') ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {invoiceMessage}
                  </p>
                )}
              </div>
            )}

            {/* Dispatch Action */}
            {orderDetail.order.orderStatus !== 'Completed' && orderDetail.order.orderStatus !== 'Cancelled' && (
              <div className="px-6 py-4 border-b border-slate-200 bg-blue-50">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-blue-800">Dispatch Management</p>
                    <p className="text-xs text-blue-600">Order: {orderDetail.order.orderId} | Status: {orderDetail.order.orderStatus}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCreateDispatch(selectedOrder)}
                    disabled={creatingDispatch}
                    className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-60"
                  >
                    {creatingDispatch ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        Creating...
                      </>
                    ) : (
                      <>
                        <Truck size={16} />
                        Create Dispatch
                      </>
                    )}
                  </button>
                </div>
                {dispatchMessage && (
                  <p className={`mt-2 rounded-lg px-3 py-2 text-xs font-medium ${dispatchMessage.startsWith('Error') ? 'bg-rose-100 text-rose-700' : 'bg-blue-100 text-blue-700'}`}>
                    {dispatchMessage}
                  </p>
                )}
              </div>
            )}

            {/* Close Order Action */}
            {orderDetail.order.orderStatus !== 'Closed' && orderDetail.order.orderStatus !== 'Cancelled' && (
              <div className="px-6 py-4 border-b border-slate-200 bg-violet-50">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-violet-800">Order Closure</p>
                    <p className="text-xs text-violet-600">Verify all steps before closing</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => checkClosureEligibility(selectedOrder)}
                    disabled={checkingClosure || closingOrder}
                    className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700 transition-colors disabled:opacity-60"
                  >
                    {checkingClosure ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        Checking...
                      </>
                    ) : (
                      'Check Closure Eligibility'
                    )}
                  </button>
                </div>

                {closureEligibility && (
                  <div className="mt-3">
                    {closureEligibility.eligible ? (
                      <div className="flex items-center justify-between rounded-lg bg-emerald-100 p-3">
                        <p className="text-sm font-medium text-emerald-800">All conditions met - Order can be closed</p>
                        <button
                          type="button"
                          onClick={() => handleCloseOrder(selectedOrder)}
                          disabled={closingOrder}
                          className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 transition-colors disabled:opacity-60"
                        >
                          {closingOrder ? (
                            <>
                              <Loader2 size={16} className="animate-spin" />
                              Closing...
                            </>
                          ) : (
                            'Close Order'
                          )}
                        </button>
                      </div>
                    ) : (
                      <div className="rounded-lg bg-amber-100 p-3">
                        <p className="text-sm font-medium text-amber-800 mb-2">Cannot close order - pending items:</p>
                        <ul className="list-disc list-inside text-xs text-amber-700 space-y-1">
                          {closureEligibility.pending.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {closureMessage && (
                  <p className={`mt-2 rounded-lg px-3 py-2 text-xs font-medium ${closureMessage.startsWith('Error') ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {closureMessage}
                  </p>
                )}
              </div>
            )}

            {/* Items Table */}
            <div className="flex-1 overflow-auto px-6 py-4">
              {detailLoading ? (
                <TableSkeleton rows={5} cols={7} />
              ) : orderDetail.items.length === 0 ? (
                <EmptyState title="No items" description="This order has no line items." />
              ) : (
                <>
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="font-medium text-slate-800">Order Items ({orderDetail.items.length})</h4>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCheckStock(selectedOrder)}
                        disabled={checkingStock || recheckingStock}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60"
                      >
                        {checkingStock ? (
                          <>
                            <Loader2 size={14} className="animate-spin" />
                            Checking...
                          </>
                        ) : (
                          <>
                            <Package size={14} />
                            Check Stock
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRecheckStock(selectedOrder)}
                        disabled={checkingStock || recheckingStock}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60"
                        title="Re-check stock with fresh inventory data (bypasses cache)"
                      >
                        {recheckingStock ? (
                          <>
                            <Loader2 size={14} className="animate-spin" />
                            Re-checking...
                          </>
                        ) : (
                          <>
                            <RotateCw size={14} />
                            Re-check Stock
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {stockCheckMessage && (
                    <p className={`rounded-lg px-3 py-2 text-xs font-medium mb-3 ${stockCheckMessage.startsWith('Error') ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'}`}>
                      {stockCheckMessage}
                    </p>
                  )}

                  {recheckMessage && (
                    <p className={`rounded-lg px-3 py-2 text-xs font-medium mb-3 ${recheckMessage.startsWith('Error') ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'}`}>
                      {recheckMessage}
                    </p>
                  )}

                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-sm">
                      <thead>
                        <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                          <th className="px-4 py-3">Part No</th>
                          <th className="px-4 py-3">Description</th>
                          <th className="px-4 py-3 text-right">Required</th>
                          <th className="px-4 py-3 text-right">Available</th>
                          <th className="px-4 py-3 text-right">Reserved</th>
                          <th className="px-4 py-3 text-right">Short</th>
                          <th className="px-4 py-3">Fulfillment</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3">Material Request</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {orderDetail.items.map((item) => {
                          const existingMR = itemMRs[item.orderItemId];
                          const hasShortage = (item.shortQty || 0) > 0;
                          const isCreating = creatingMR[item.orderItemId];

                          return (
                            <tr key={item.orderItemId} className="hover:bg-slate-50">
                              <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{item.partNo || '—'}</td>
                              <td className="px-4 py-3 text-slate-600 max-w-xs truncate">{item.description || '—'}</td>
                              <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatNumber(item.requiredQty || 0)}</td>
                              <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatNumber(item.availableQty || 0)}</td>
                              <td className="whitespace-nowrap px-4 py-3 text-right text-blue-700 font-medium">{formatNumber(item.reservedQty || 0)}</td>
                              <td className="whitespace-nowrap px-4 py-3 text-right font-medium" style={{ color: hasShortage ? '#b91c1c' : '#166534' }}>
                                {formatNumber(item.shortQty || 0)}
                              </td>
                              <td className="px-4 py-3">
                                <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', fulfillmentBadgeClass(item.fulfillmentType))}>
                                  {item.fulfillmentType || 'Pending'}
                                </span>
                              </td>
                              <td className="px-4 py-3">
                                <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', itemStatusBadgeClass(item.itemStatus))}>
                                  {item.itemStatus || 'Pending'}
                                </span>
                              </td>
                              <td className="px-4 py-3">
                                {existingMR ? (
                                  <div className="flex items-center gap-2">
                                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', mrStatusBadgeClass(existingMR.requestStatus))}>
                                      {existingMR.requestStatus}
                                    </span>
                                    <span className="text-[10px] text-slate-500">{existingMR.mrId}</span>
                                  </div>
                                ) : hasShortage ? (
                                  <button
                                    type="button"
                                    onClick={() => handleCreateMR(selectedOrder, item.orderItemId)}
                                    disabled={isCreating}
                                    className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-amber-700 bg-amber-50 hover:bg-amber-100 rounded transition-colors disabled:opacity-60"
                                  >
                                    {isCreating ? (
                                      <Loader2 size={12} className="animate-spin" />
                                    ) : (
                                      <FileText size={12} />
                                    )}
                                    Create MR
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}