'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, CheckCircle, AlertCircle, Loader2, Eye, Package, FileText, RotateCw, Truck, PackageCheck, Plus, Pencil, Trash2 } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import Pagination from '@/components/tables/Pagination';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS = ['All Orders', 'Processing', 'Material Required', 'Ready', 'Completed', 'Cancelled'];

const STATUS_BADGE = {
  Processing: 'bg-amber-50 text-amber-700 ring-amber-200',
  'Material Required': 'bg-violet-50 text-violet-700 ring-violet-200',
  Ready: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Completed: 'bg-slate-100 text-slate-700 ring-slate-300',
  Cancelled: 'bg-red-50 text-red-700 ring-red-200',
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
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [orderDetail, setOrderDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [checkingStockMap, setCheckingStockMap] = useState({});
  const [stockCheckMessage, setStockCheckMessage] = useState('');
  const [recheckingStockMap, setRecheckingStockMap] = useState({});
  const [recheckMessage, setRecheckMessage] = useState('');
  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const [invoiceMessage, setInvoiceMessage] = useState('');
  const [creatingDispatch, setCreatingDispatch] = useState(false);
  const [dispatchMessage, setDispatchMessage] = useState('');
  const [orderDispatches, setOrderDispatches] = useState([]);
  const [orderDeliveries, setOrderDeliveries] = useState([]);
  const [creatingDelivery, setCreatingDelivery] = useState(false);
  const [deliveryMessage, setDeliveryMessage] = useState('');
  const [closingOrder, setClosingOrder] = useState(false);
  const [closureMessage, setClosureMessage] = useState('');
  const [closureEligibility, setClosureEligibility] = useState(null);
  const [checkingClosure, setCheckingClosure] = useState(false);
  const [orderMR, setOrderMR] = useState(null);
  const [creatingMR, setCreatingMR] = useState(false);
  const [mrActionMessage, setMrActionMessage] = useState('');
  const [cancellingOrder, setCancellingOrder] = useState(false);
  const [cancelMessage, setCancelMessage] = useState('');
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [itemForm, setItemForm] = useState({ partNo: '', requiredQty: '' });
  const [itemSaving, setItemSaving] = useState(false);
  const [itemError, setItemError] = useState('');
  const [deletingItemId, setDeletingItemId] = useState(null);
  const modalRef = useRef(null);
  const pageRef = useRef(1);
  const tabRef = useRef('All Orders');
  const reqSeqRef = useRef(0);

  const loadOrders = useCallback(async (pageNum, status) => {
    const nextPage = typeof pageNum === 'number' ? pageNum : pageRef.current;
    const nextStatus = typeof status === 'string' ? status : tabRef.current;
    pageRef.current = nextPage;
    tabRef.current = nextStatus;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(nextPage), limit: '20' });
      if (nextStatus && nextStatus !== 'All Orders') params.set('status', nextStatus);
      const res = await fetch(`/api/orders?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load orders');
      if (seq !== reqSeqRef.current) return;
      setOrders(json.data || []);
      setPagination(json.pagination || null);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err.message);
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, []);

  // Loads the single order-level Material Request for this order (if any).
  const loadOrderMR = useCallback(async (orderId) => {
    try {
      const res = await fetch('/api/material-requests');
      const json = await res.json();
      if (!res.ok) return;
      const mrs = json.data || [];
      const active = mrs.find((mr) => mr.orderId === orderId && mr.status !== 'Cancelled');
      setOrderMR(active || null);
    } catch (err) {
      console.error('Failed to load material requests:', err);
    }
  }, []);

  const loadOrderDetail = useCallback(async (orderId) => {
    setDetailLoading(true);
    setDetailError(null);
    setStockCheckMessage('');
    setRecheckMessage('');
    setClosureEligibility(null);
    setClosureMessage('');
    setInvoiceMessage('');
    setDispatchMessage('');
    setDeliveryMessage('');
    setOrderMR(null);
    setMrActionMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load order details');
      setOrderDetail(json.data);
      setSelectedOrder(orderId);
      setDetailError(null);
      await loadOrderMR(orderId);
      const [dispatchRes, deliveryRes] = await Promise.all([
        fetch(`/api/dispatch?orderId=${orderId}`).then((r) => r.json()).catch(() => ({ data: [] })),
        fetch(`/api/delivery?orderId=${orderId}`).then((r) => r.json()).catch(() => ({ data: [] })),
      ]);
      setOrderDispatches(dispatchRes.data || []);
      setOrderDeliveries(deliveryRes.data || []);

      // Auto stock check if not yet checked (fallback for orders created before auto-check was added)
      const stockNotChecked = !(json.data?.items?.some((item) => item.fulfillmentType && item.fulfillmentType.trim() !== ''));
      if (stockNotChecked && json.data?.items?.length > 0) {
        try {
          const stockRes = await fetch(`/api/orders/${orderId}/check-stock`, { method: 'POST' });
          const stockJson = await stockRes.json();
          if (stockRes.ok) {
            setStockCheckMessage(`Auto-checked ${stockJson.itemsChecked} item(s), updated ${stockJson.itemsUpdated}. Stage: ${stockJson.newStage}`);
            // Reload detail to reflect updated stock data
            const refreshed = await fetch(`/api/orders/${orderId}`);
            const refreshedJson = await refreshed.json();
            if (refreshed.ok) setOrderDetail(refreshedJson.data);
          }
        } catch {
          // Silently fail — user can manually check stock
        }
      }
    } catch (err) {
      setDetailError(err.message);
      setSelectedOrder(orderId);
      setOrderDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, [loadOrderMR]);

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
      if (pageRef.current !== 1) {
        setPage(1);
      } else {
        await loadOrders();
      }
    }
  }, [loadOrders]);

  const handleCheckStock = useCallback(async (orderId) => {
    setCheckingStockMap((prev) => ({ ...prev, [orderId]: true }));
    setStockCheckMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}/check-stock`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Stock check failed');

      const msg = `Checked ${json.itemsChecked} item(s), updated ${json.itemsUpdated}. Order stage: ${json.newStage}`;
      setStockCheckMessage(msg);

      if (selectedOrder === orderId) {
        await loadOrderDetail(orderId);
      } else {
        await loadOrders();
      }
    } catch (err) {
      setStockCheckMessage(`Error: ${err.message}`);
    } finally {
      setCheckingStockMap((prev) => ({ ...prev, [orderId]: false }));
    }
  }, [selectedOrder, loadOrderDetail, loadOrders]);

  const handleRecheckStock = useCallback(async (orderId) => {
    setRecheckingStockMap((prev) => ({ ...prev, [orderId]: true }));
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
      setRecheckingStockMap((prev) => ({ ...prev, [orderId]: false }));
    }
  }, [loadOrderDetail]);

  // ONE Material Request per Order. Idempotent: the backend returns the
  // existing MR (existingMRId) when one already exists for this Order.
  const handleCreateMR = useCallback(async (orderId) => {
    if (!window.confirm('Create one Material Request for this order? It covers all of the order\'s short items.')) {
      return;
    }
    setCreatingMR(true);
    setMrActionMessage('');
    try {
      const res = await fetch('/api/material-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      const json = await res.json().catch(() => ({}));

      let targetMrId = '';
      if (res.ok && json.mrId) {
        targetMrId = json.mrId;
      } else if (json.existingMRId) {
        // Duplicate prevention — open the existing MR instead of creating another.
        targetMrId = json.existingMRId;
      } else {
        throw new Error(json.error || 'Failed to create Material Request');
      }

      // Open the order-level MR detail.
      window.location.assign(`/orders/material-requests?mr=${encodeURIComponent(targetMrId)}`);
    } catch (err) {
      setMrActionMessage(`Error: ${err.message}`);
    } finally {
      setCreatingMR(false);
    }
  }, []);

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

  const handleCreateDispatch = useCallback(async (orderId) => {
    if (!window.confirm('Create a dispatch for this order?')) {
      return;
    }
    setCreatingDispatch(true);
    setDispatchMessage('');
    try {
      const totalQty = orderDetail?.items?.reduce((sum, item) => sum + (item.orderedQty || item.requiredQty || 0), 0) || 0;
      if (totalQty <= 0) {
        throw new Error('Cannot dispatch: total quantity is 0');
      }
      const invoiceRes = await fetch(`/api/invoices?orderId=${orderId}`);
      const invoiceJson = await invoiceRes.json();
      const invoice = invoiceJson.data?.[0];
      if (!invoice) throw new Error('No active invoice found for this order. Create an invoice first.');
      if (invoice.invoiceStatus === 'Cancelled') throw new Error('Invoice is cancelled. Cannot dispatch against a cancelled invoice.');
      const res = await fetch('/api/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, invoiceId: invoice.invoiceId, dispatchQty: totalQty }),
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

  const handleCreateDelivery = useCallback(async (dispatchId) => {
    if (!window.confirm('Mark this dispatch as delivered?')) {
      return;
    }
    setCreatingDelivery(true);
    setDeliveryMessage('');
    try {
      const res = await fetch('/api/delivery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dispatchId }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to create delivery');
      }
      setDeliveryMessage(`Delivery created: ${json.deliveryId}`);
      await loadOrderDetail(selectedOrder);
    } catch (err) {
      setDeliveryMessage(`Error: ${err.message}`);
    } finally {
      setCreatingDelivery(false);
    }
  }, [loadOrderDetail, selectedOrder]);

  const handleUpdateDispatch = useCallback(async (dispatchId, updates) => {
    try {
      const res = await fetch(`/api/dispatch/${dispatchId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update dispatch');
      await loadOrderDetail(selectedOrder);
    } catch (err) {
      setDispatchMessage(`Error: ${err.message}`);
    }
  }, [loadOrderDetail, selectedOrder]);

  const handleUpdateDelivery = useCallback(async (deliveryId, updates) => {
    try {
      const res = await fetch(`/api/delivery/${deliveryId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update delivery');
      setDeliveryMessage('Delivery updated');
      await loadOrderDetail(selectedOrder);
    } catch (err) {
      setDeliveryMessage(`Error: ${err.message}`);
    }
  }, [loadOrderDetail, selectedOrder]);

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

  const handleCancelOrder = useCallback(async (orderId) => {
    if (!window.confirm('Cancel this order? It will no longer appear in active orders and sync will not recreate it.')) {
      return;
    }
    setCancellingOrder(true);
    setCancelMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to cancel order');
      setCancelMessage('Order cancelled successfully');
      await loadOrderDetail(orderId);
    } catch (err) {
      setCancelMessage(`Error: ${err.message}`);
    } finally {
      setCancellingOrder(false);
    }
  }, [loadOrderDetail]);

  const openAddItem = useCallback(() => {
    setEditingItem(null);
    setItemForm({ partNo: '', requiredQty: '' });
    setItemError('');
    setItemModalOpen(true);
  }, []);

  const openEditItem = useCallback((item) => {
    setEditingItem(item);
    setItemForm({ partNo: item.partNo || '', requiredQty: item.requiredQty || item.orderedQty || '' });
    setItemError('');
    setItemModalOpen(true);
  }, []);

  const handleSaveItem = useCallback(async (e) => {
    e.preventDefault();
    if (!selectedOrder) return;
    setItemSaving(true);
    setItemError('');
    try {
      if (editingItem) {
        const res = await fetch(`/api/orders/${selectedOrder}/items/${editingItem.orderItemId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ partNo: itemForm.partNo, requiredQty: Number(itemForm.requiredQty) }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to update item');
      } else {
        const res = await fetch(`/api/orders/${selectedOrder}/items`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ partNo: itemForm.partNo, requiredQty: Number(itemForm.requiredQty) }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to add item');
      }
      setItemModalOpen(false);
      await loadOrderDetail(selectedOrder);
    } catch (err) {
      setItemError(err.message);
    } finally {
      setItemSaving(false);
    }
  }, [selectedOrder, editingItem, itemForm, loadOrderDetail]);

  const handleDeleteItem = useCallback(async (orderItemId, partNo) => {
    if (!selectedOrder) return;
    if (!window.confirm(`Delete Part "${partNo}" from this order? This action cannot be undone.`)) {
      return;
    }
    setDeletingItemId(orderItemId);
    try {
      const res = await fetch(`/api/orders/${selectedOrder}/items/${orderItemId}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to delete item');
      await loadOrderDetail(selectedOrder);
    } catch (err) {
      alert(err.message);
    } finally {
      setDeletingItemId(null);
    }
  }, [selectedOrder, loadOrderDetail]);

  const closeDetail = useCallback(() => {
    setSelectedOrder(null);
    setOrderDetail(null);
    setDetailError(null);
    setStockCheckMessage('');
    setRecheckMessage('');
    setInvoiceMessage('');
    setDispatchMessage('');
    setDeliveryMessage('');
    setOrderDispatches([]);
    setOrderDeliveries([]);
    setClosureMessage('');
    setClosureEligibility(null);
    setOrderMR(null);
    setMrActionMessage('');
    setCancelMessage('');
    setItemModalOpen(false);
    setEditingItem(null);
    setItemForm({ partNo: '', requiredQty: '' });
    setItemError('');
  }, []);

  useEffect(() => {
    runSync();
  }, [runSync]);

  useEffect(() => {
    pageRef.current = page;
    tabRef.current = activeTab;
  }, [page, activeTab]);

  useEffect(() => {
    loadOrders(page, activeTab);
  }, [page, activeTab, loadOrders]);

  // Fix K: ESC key close modal
  useEffect(() => {
    if (!selectedOrder) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') closeDetail();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [selectedOrder, closeDetail]);

  // Fix L: Body scroll lock when modal open
  useEffect(() => {
    if (selectedOrder) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [selectedOrder]);

  // Fix G: Check if stock was actually checked — fulfillmentType is only populated by checkOrderStock/recheckOrderStock
  const hasStockBeenChecked = orderDetail?.summary?.stockChecked ?? (orderDetail?.items?.some((item) => item.fulfillmentType && item.fulfillmentType.trim() !== '') ?? false);
  const allItemsFullyAvailable = orderDetail?.summary?.allItemsFullyAvailable ?? false;
  const stockStatusText = orderDetail?.summary?.hasShortage
    ? 'Material Required'
    : allItemsFullyAvailable
      ? 'Full Stock'
      : hasStockBeenChecked
        ? 'Partial Stock'
        : 'Pending Stock Check';

  // Fix ISSUE 2: Closure only relevant after stock has been checked and items are ready
  const canShowClosure = orderDetail?.order &&
    orderDetail.order.orderStatus !== 'Closed' &&
    orderDetail.order.orderStatus !== 'Cancelled' &&
    orderDetail.order.currentStage !== 'Order Received' &&
    orderDetail.order.currentStage !== 'Material Required';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setActiveTab(tab);
                setPage(1);
              }}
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
        <ErrorState message={error} onRetry={() => loadOrders()} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={9} />
        </div>
      ) : !orders || orders.length === 0 ? (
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
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3">Expected Delivery</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {orders.map((order) => (
                <tr key={order.orderId} className="hover:bg-slate-50 cursor-pointer" onClick={() => loadOrderDetail(order.orderId)}>
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{order.orderId}</td>
                  <td className="px-4 py-3 text-slate-700">{order.customerName || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{order.quotationNo || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{order.orderNumber || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{order.orderDate ? formatDisplayDate(order.orderDate) : '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatCurrency(order.orderValue)}</td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(order.orderStatus))}>
                      {order.orderStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{order.currentStage || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {order.expectedDeliveryDate ? formatDisplayDate(order.expectedDeliveryDate) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pagination && (
            <Pagination
              pagination={{ ...pagination, pageSize: pagination.limit }}
              onPageChange={setPage}
            />
          )}
        </div>
      )}

      {/* Order Detail Modal — Fix E: show when selectedOrder is set */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-2 sm:p-4" onClick={closeDetail}>
          <div ref={modalRef} className="bg-white rounded-xl shadow-xl w-[92vw] max-w-[1400px] h-[92vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            {/* Header — fixed, never scrolls */}
            <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Order: {detailLoading ? selectedOrder : (orderDetail?.order?.orderId || selectedOrder)}
                </h3>
                <p className="text-sm text-slate-500">{orderDetail?.order?.customerName || '—'}</p>
              </div>
              <button
                type="button"
                onClick={closeDetail}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            {/* Fix F: Show error in modal */}
            {detailError && !detailLoading && (
              <div className="px-6 py-4 bg-rose-50 border-b border-rose-200 shrink-0">
                <div className="flex items-center gap-2">
                  <AlertCircle size={16} className="text-rose-600" />
                  <p className="text-sm font-medium text-rose-800">{detailError}</p>
                </div>
                <button
                  type="button"
                  onClick={() => loadOrderDetail(selectedOrder)}
                  className="mt-2 text-xs font-medium text-rose-700 underline hover:text-rose-900"
                >
                  Retry
                </button>
              </div>
            )}

            {/* Fix E: Loading skeleton in modal */}
            {detailLoading && (
              <div className="flex-1 p-6">
                <TableSkeleton rows={5} cols={7} />
              </div>
            )}

            {/* Content — scrollable area */}
            {!detailLoading && orderDetail && (
              <div className="flex-1 overflow-y-auto min-h-0">
                {/* Order Info */}
                <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-slate-50 grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 text-sm">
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
                <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-white grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-4 text-sm">
                  <div className="text-center p-2 sm:p-3 bg-slate-50 rounded-lg">
                    <p className="text-[10px] sm:text-xs text-slate-500">Total Required</p>
                    <p className="text-lg sm:text-xl font-bold text-slate-900">{formatNumber(orderDetail.summary.totalRequired)}</p>
                  </div>
                  <div className="text-center p-2 sm:p-3 bg-emerald-50 rounded-lg">
                    <p className="text-[10px] sm:text-xs text-emerald-700">Available</p>
                    <p className="text-lg sm:text-xl font-bold text-emerald-900">{formatNumber(orderDetail.summary.totalAvailable)}</p>
                  </div>
                  <div className="text-center p-2 sm:p-3 bg-blue-50 rounded-lg">
                    <p className="text-[10px] sm:text-xs text-blue-700">Reserved</p>
                    <p className="text-lg sm:text-xl font-bold text-blue-900">{formatNumber(orderDetail.summary.totalReserved)}</p>
                  </div>
                  <div className="text-center p-2 sm:p-3 bg-rose-50 rounded-lg">
                    <p className="text-[10px] sm:text-xs text-rose-700">Short</p>
                    <p className="text-lg sm:text-xl font-bold text-rose-900">{formatNumber(orderDetail.summary.totalShort)}</p>
                  </div>
                  <div className="text-center p-2 sm:p-3 rounded-lg col-span-2 sm:col-span-1" style={{ backgroundColor: stockStatusText === 'Material Required' ? '#fef2f2' : stockStatusText === 'Full Stock' ? '#f0fdf4' : stockStatusText === 'Partial Stock' ? '#fffbeb' : '#f8fafc' }}>
                    <p className="text-[10px] sm:text-xs" style={{ color: stockStatusText === 'Material Required' ? '#b91c1c' : stockStatusText === 'Full Stock' ? '#166534' : stockStatusText === 'Partial Stock' ? '#92400e' : '#64748b' }}>Stock Status</p>
                    <p className="font-bold text-xs sm:text-sm" style={{ color: stockStatusText === 'Material Required' ? '#b91c1c' : stockStatusText === 'Full Stock' ? '#166534' : stockStatusText === 'Partial Stock' ? '#92400e' : '#64748b' }}>
                      {stockStatusText}
                    </p>
                  </div>
                </div>

                {/* Material Required — ONE order-level Create MR action */}
                {(orderDetail.summary.hasShortage || orderMR) &&
                  orderDetail.order.orderStatus !== 'Cancelled' &&
                  orderDetail.order.orderStatus !== 'Closed' && (
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-rose-50">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-rose-800">Material Required</p>
                        <p className="text-xs text-rose-600">
                          {orderMR
                            ? `Material Request ${orderMR.mrId} exists for this order.`
                            : `One Material Request covers all short items — ${formatNumber(orderDetail.summary.totalShort)} unit(s) short.`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (orderMR) {
                            window.location.assign(`/orders/material-requests?mr=${encodeURIComponent(orderMR.mrId)}`);
                          } else {
                            handleCreateMR(selectedOrder);
                          }
                        }}
                        disabled={creatingMR}
                        className="flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 transition-colors disabled:opacity-60"
                      >
                        {creatingMR ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <FileText size={16} />
                        )}
                        {creatingMR ? 'Creating...' : orderMR ? 'View MR' : 'Create MR'}
                      </button>
                    </div>
                    {mrActionMessage && (
                      <p className={`mt-2 rounded-lg px-3 py-2 text-xs font-medium ${mrActionMessage.startsWith('Error') ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                        {mrActionMessage}
                      </p>
                    )}
                  </div>
                )}

                {/* Billing Action — Fix H: require all items fully available for billing readiness */}
                {allItemsFullyAvailable && hasStockBeenChecked && orderDetail.items.length > 0 && orderDetail.order.currentStage !== 'Order Received' && (orderDetail.order.orderStatus === 'Processing' || orderDetail.order.orderStatus === 'Ready' || orderDetail.order.orderStatus === 'Won') && (
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-emerald-50">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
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

                {/* Dispatch Action — Fix I: check invoice exists */}
                {orderDetail.order.orderStatus !== 'Completed' && orderDetail.order.orderStatus !== 'Cancelled' && (
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-blue-50">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-blue-800">Dispatch Management</p>
                        <p className="text-xs text-blue-600 truncate">Order: {orderDetail.order.orderId} | Status: {orderDetail.order.orderStatus}</p>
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
                    {orderDispatches.length > 0 && (
                      <div className="mt-3 space-y-2">
                        {orderDispatches.map((d) => (
                          <div key={d.dispatchId} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg bg-white p-3 ring-1 ring-inset ring-blue-200">
                            <div className="text-xs space-y-1">
                              <p className="font-medium text-blue-900">{d.dispatchNumber || d.dispatchId}</p>
                              <p className="text-blue-700">Status: <span className="font-medium">{d.dispatchStatus}</span>{d.transporter ? ` | ${d.transporter}` : ''}{d.vehicleNumber ? ` | ${d.vehicleNumber}` : ''}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              {d.dispatchStatus === 'Pending' && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateDispatch(d.dispatchId, { 'Dispatch Status': 'Completed' })}
                                  className="rounded bg-blue-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
                                >
                                  Mark Completed
                                </button>
                              )}
                              {d.dispatchStatus === 'Completed' && (
                                <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700">Completed</span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Delivery Action */}
                {orderDetail.order.orderStatus !== 'Completed' && orderDetail.order.orderStatus !== 'Cancelled' && (
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-teal-50">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-teal-800">Delivery Management</p>
                        <p className="text-xs text-teal-600">Track delivery status and proof of delivery</p>
                      </div>
                      {orderDispatches.some((d) => d.dispatchStatus === 'Completed') && !orderDeliveries.some((d) => d.deliveryStatus !== 'Cancelled') && (
                        <button
                          type="button"
                          onClick={() => {
                            const completedDispatch = orderDispatches.find((d) => d.dispatchStatus === 'Completed');
                            if (completedDispatch) handleCreateDelivery(completedDispatch.dispatchId);
                          }}
                          disabled={creatingDelivery}
                          className="flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors disabled:opacity-60"
                        >
                          {creatingDelivery ? (
                            <>
                              <Loader2 size={16} className="animate-spin" />
                              Creating...
                            </>
                          ) : (
                            <>
                              <PackageCheck size={16} />
                              Create Delivery
                            </>
                          )}
                        </button>
                      )}
                    </div>
                    {deliveryMessage && (
                      <p className={`mt-2 rounded-lg px-3 py-2 text-xs font-medium ${deliveryMessage.startsWith('Error') ? 'bg-rose-100 text-rose-700' : 'bg-teal-100 text-teal-700'}`}>
                        {deliveryMessage}
                      </p>
                    )}
                    {orderDeliveries.length > 0 && (
                      <div className="mt-3 space-y-2">
                        {orderDeliveries.map((dl) => (
                          <div key={dl.deliveryId} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg bg-white p-3 ring-1 ring-inset ring-teal-200">
                            <div className="text-xs space-y-1">
                              <p className="font-medium text-teal-900">{dl.deliveryId}</p>
                              <p className="text-teal-700">Status: <span className="font-medium">{dl.deliveryStatus}</span>{dl.receivedBy ? ` | Received by: ${dl.receivedBy}` : ''}</p>
                              {dl.podNumber && <p className="text-teal-600">POD: {dl.podNumber}</p>}
                            </div>
                            <div className="flex items-center gap-2">
                              {dl.deliveryStatus === 'Pending' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateDelivery(dl.deliveryId, { 'Delivery Status': 'Completed' })}
                                    className="rounded bg-teal-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-teal-700"
                                  >
                                    Mark Completed
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateDelivery(dl.deliveryId, { 'Delivery Status': 'Verified' })}
                                    className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                                  >
                                    Verify
                                  </button>
                                </>
                              )}
                              {dl.deliveryStatus === 'Completed' && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateDelivery(dl.deliveryId, { 'Delivery Status': 'Verified' })}
                                  className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                                >
                                  Verify
                                </button>
                              )}
                              {dl.deliveryStatus === 'Verified' && (
                                <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700">Verified</span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Close Order Action — Fix ISSUE 2: only show when order is past early stages */}
                {canShowClosure && (
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-violet-50">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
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

                {/* Cancel Order Action */}
                {orderDetail.order.orderStatus !== 'Cancelled' && orderDetail.order.orderStatus !== 'Closed' && (
                  <div className="px-4 sm:px-6 py-3 border-b border-slate-200 bg-red-50">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-red-800">Cancel Order</p>
                        <p className="text-xs text-red-600">This will stop sync from recreating this order</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCancelOrder(selectedOrder)}
                        disabled={cancellingOrder}
                        className="flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 transition-colors disabled:opacity-60"
                      >
                        {cancellingOrder ? (
                          <>
                            <Loader2 size={16} className="animate-spin" />
                            Cancelling...
                          </>
                        ) : (
                          'Cancel Order'
                        )}
                      </button>
                    </div>
                    {cancelMessage && (
                      <p className={`mt-2 rounded-lg px-3 py-2 text-xs font-medium ${cancelMessage.startsWith('Error') ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                        {cancelMessage}
                      </p>
                    )}
                  </div>
                )}

                {/* Items Table */}
                <div className="px-4 sm:px-6 py-4">
                  {orderDetail.items.length === 0 ? (
                    <div className="text-center py-6">
                      <EmptyState title="No items" description="This order has no line items." />
                      <button
                        type="button"
                        onClick={openAddItem}
                        className="mt-3 flex items-center gap-1.5 mx-auto px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                      >
                        <Plus size={14} />
                        Add First Item
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="font-medium text-slate-800">Order Items ({orderDetail.items.length})</h4>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={openAddItem}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                          >
                            <Plus size={14} />
                            Add Item
                          </button>
                          {!hasStockBeenChecked ? (
                            <button
                              type="button"
                              onClick={() => handleCheckStock(selectedOrder)}
                              disabled={checkingStockMap[selectedOrder] || recheckingStockMap[selectedOrder]}
                              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60"
                            >
                              {checkingStockMap[selectedOrder] ? (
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
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleRecheckStock(selectedOrder)}
                              disabled={checkingStockMap[selectedOrder] || recheckingStockMap[selectedOrder]}
                              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60"
                              title="Re-check stock with fresh inventory data (bypasses cache)"
                            >
                              {recheckingStockMap[selectedOrder] ? (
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
                          )}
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
                        <table className="min-w-full divide-y divide-slate-200 text-xs sm:text-sm">
                          <thead>
                            <tr className="bg-slate-50 text-left text-[10px] sm:text-xs font-medium uppercase tracking-wide text-slate-500">
                              <th className="px-2 sm:px-4 py-3">Part No</th>
                              <th className="px-2 sm:px-4 py-3 hidden sm:table-cell">Description</th>
                              <th className="px-2 sm:px-4 py-3 text-right">Req</th>
                              <th className="px-2 sm:px-4 py-3 text-right">Avail</th>
                              <th className="px-2 sm:px-4 py-3 text-right hidden md:table-cell">Res</th>
                              <th className="px-2 sm:px-4 py-3 text-right">Short</th>
                              <th className="px-2 sm:px-4 py-3 hidden lg:table-cell">Fulfillment</th>
                              <th className="px-2 sm:px-4 py-3">Status</th>
                              <th className="px-2 sm:px-4 py-3">MR</th>
                              <th className="px-2 sm:px-4 py-3">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white">
                            {orderDetail.items.map((item) => {
                              const hasShortage = (item.shortQty || 0) > 0;

                              return (
                                <tr key={item.orderItemId} className="hover:bg-slate-50">
                                  <td className="whitespace-nowrap px-2 sm:px-4 py-3 font-medium text-slate-800">{item.partNo || '—'}</td>
                                  <td className="px-2 sm:px-4 py-3 text-slate-600 max-w-xs truncate hidden sm:table-cell">{item.description || '—'}</td>
                                  <td className="whitespace-nowrap px-2 sm:px-4 py-3 text-right text-slate-700">{formatNumber(item.requiredQty || 0)}</td>
                                  <td className="whitespace-nowrap px-2 sm:px-4 py-3 text-right text-slate-700">{formatNumber(item.availableQty || 0)}</td>
                                  <td className="whitespace-nowrap px-2 sm:px-4 py-3 text-right text-blue-700 font-medium hidden md:table-cell">{formatNumber(item.reservedQty || 0)}</td>
                                  <td className="whitespace-nowrap px-2 sm:px-4 py-3 text-right font-medium" style={{ color: hasShortage ? '#b91c1c' : '#166534' }}>
                                    {formatNumber(item.shortQty || 0)}
                                  </td>
                                  <td className="px-2 sm:px-4 py-3 hidden lg:table-cell">
                                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] sm:text-[11px] font-medium ring-1 ring-inset', fulfillmentBadgeClass(item.fulfillmentType))}>
                                      {item.fulfillmentType || 'Pending'}
                                    </span>
                                  </td>
                                  <td className="px-2 sm:px-4 py-3">
                                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] sm:text-[11px] font-medium ring-1 ring-inset', itemStatusBadgeClass(item.itemStatus))}>
                                      {item.itemStatus || 'Pending'}
                                    </span>
                                  </td>
                                  <td className="px-2 sm:px-4 py-3">
                                    {orderMR ? (
                                      <div className="flex items-center gap-1 sm:gap-2">
                                        <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] sm:text-[11px] font-medium ring-1 ring-inset', mrStatusBadgeClass(orderMR.status))}>
                                          {orderMR.status}
                                        </span>
                                        <span className="text-[9px] sm:text-[10px] text-slate-500 hidden sm:inline">{orderMR.mrId}</span>
                                      </div>
                                    ) : (
                                      <span className="text-[10px] sm:text-[11px] text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="px-2 sm:px-4 py-3">
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => openEditItem(item)}
                                        className="p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                                        title="Edit item"
                                      >
                                        <Pencil size={12} />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteItem(item.orderItemId, item.partNo)}
                                        disabled={deletingItemId === item.orderItemId}
                                        className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors disabled:opacity-50"
                                        title="Delete item"
                                      >
                                        {deletingItemId === item.orderItemId ? (
                                          <Loader2 size={12} className="animate-spin" />
                                        ) : (
                                          <Trash2 size={12} />
                                        )}
                                      </button>
                                    </div>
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
            )}
          </div>
        </div>
      )}

      {/* Add/Edit Item Modal */}
      {itemModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={() => setItemModalOpen(false)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {editingItem ? 'Edit Order Item' : 'Add Order Item'}
              </h3>
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded hover:bg-slate-100"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <form onSubmit={handleSaveItem} className="px-6 py-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Part Number *</label>
                <input
                  type="text"
                  value={itemForm.partNo}
                  onChange={(e) => setItemForm({ ...itemForm, partNo: e.target.value })}
                  required
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                  placeholder="e.g. 0101 1951 40"
                />
                <p className="mt-1 text-[11px] text-slate-400">Must exist in Inventory</p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Required Quantity *</label>
                <input
                  type="number"
                  min="1"
                  value={itemForm.requiredQty}
                  onChange={(e) => setItemForm({ ...itemForm, requiredQty: e.target.value })}
                  required
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                  placeholder="1"
                />
              </div>
              {itemError && <p className="text-xs text-rose-600">{itemError}</p>}
              <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setItemModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={itemSaving}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {itemSaving && <Loader2 size={14} className="animate-spin" />}
                  {editingItem ? 'Update' : 'Add Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
