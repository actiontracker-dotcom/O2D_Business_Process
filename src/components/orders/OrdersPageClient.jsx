'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, CheckCircle, AlertCircle, Loader2, Eye, Package, FileText, RotateCw, Plus, Pencil, Trash2, MoreVertical, Search, Filter, X, Calendar } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import Pagination from '@/components/tables/Pagination';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { LIFECYCLE, LIFECYCLE_TABS, LIFECYCLE_BADGE_CLASS, normalizeLifecycle, moduleCanAct, isTerminal, INVOICEABLE_STATUSES, PRE_INVOICE_STATUSES } from '@/lib/orders/orderLifecycle';
import TrackerTimeline from './TrackerTimeline';

// Single master Order Lifecycle Status — identical on every module page.
const STATUS_TABS = ['All Orders', ...LIFECYCLE_TABS];

// ---------------------------------------------------------------------------
// Date helpers (ISO YYYY-MM-DD <-> DD-MM-YYYY display)
// ---------------------------------------------------------------------------

/** Converts an ISO date (YYYY-MM-DD) to DD-MM-YYYY for display. */
function toDMY(iso) {
  if (!iso) return '';
  const parts = String(iso).split('-');
  if (parts.length !== 3) return iso;
  const [y, m, d] = parts;
  return `${d.padStart(2, '0')}-${m.padStart(2, '0')}-${y}`;
}

/** Computes preset dates (local time) in ISO YYYY-MM-DD for the date inputs. */
function computePresetDates(range) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth(); // 0-indexed
  const d = now.getDate();
  const w = now.getDay(); // 0 = Sunday .. 6 = Saturday

  const pad = (n) => String(n).padStart(2, '0');
  const iso = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

  switch (range) {
    case 'Today':
      return { from: iso(now), to: iso(now) };
    case 'This Week': {
      const daysSinceMonday = (w + 6) % 7;
      const monday = new Date(y, m, d - daysSinceMonday);
      const sunday = new Date(y, m, d + (6 - daysSinceMonday));
      return { from: iso(monday), to: iso(sunday) };
    }
    case 'This Month':
      return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) };
    case 'This Year':
      return { from: iso(new Date(y, 0, 1)), to: iso(new Date(y, 11, 31)) };
    case 'Last Month': {
      const prevMonth = m === 0 ? 11 : m - 1;
      const prevYear = m === 0 ? y - 1 : y;
      return { from: iso(new Date(prevYear, prevMonth, 1)), to: iso(new Date(prevYear, prevMonth + 1, 0)) };
    }
    case 'Last Year': {
      const ly = y - 1;
      return { from: iso(new Date(ly, 0, 1)), to: iso(new Date(ly, 11, 31)) };
    }
    case 'Custom Date':
    default:
      return { from: '', to: '' };
  }
}

const DATE_RANGE_OPTIONS = ['This Month', 'Today', 'This Week', 'This Year', 'Last Month', 'Last Year', 'Custom Date'];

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

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

function fulfillmentBadgeClass(type) {
  return FULFILLMENT_BADGE[type] || 'bg-slate-50 text-slate-600 ring-slate-200';
}

function itemStatusBadgeClass(status) {
  return ITEM_STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

/**
 * Order-page next-action label only. Downstream work (Send to Payment, Verify
 * Payment, Dispatch, Delivery) belongs to those department pages — never here.
 */
async function fetchOrderDetail(orderId) {
  const res = await fetch(`/api/orders/${orderId}`);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || 'Failed to load order details');
  return json.data;
}

function orderPageNextAction(status) {
  const s = normalizeLifecycle(status);
  switch (s) {
    case LIFECYCLE.PROCESSING:
    case LIFECYCLE.WON:
      return 'Create Invoice or Create MR';
    case LIFECYCLE.MATERIAL_REQUIRED:
      return 'Create MR or Invoice Available';
    // Legacy records only: no new orders enter this status, but existing ones
    // must still surface their next action so they can be invoiced.
    case LIFECYCLE.MATERIAL_AVAILABLE:
      return 'Create Invoice';
    case LIFECYCLE.INVOICE:
      return 'Waiting for Invoice Department';
    case LIFECYCLE.PAYMENT:
      return 'Waiting for Accounts (Payment)';
    case LIFECYCLE.DISPATCH:
      return 'Waiting for Logistics (Dispatch)';
    case LIFECYCLE.DELIVERY:
      return 'Waiting for Logistics (Delivery)';
    case LIFECYCLE.DELIVERED:
      return 'Completed';
    case LIFECYCLE.CANCELLED:
      return 'Cancelled';
    case LIFECYCLE.CLOSED:
      return 'Closed';
    default:
      return '';
  }
}

export default function OrdersPageClient() {
  const { role } = useSession();
  const [orders, setOrders] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All Orders');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);
  const [showFilters, setShowFilters] = useState(false);

  // ---------- Filter state ----------
  // Default date range is This Month (current calendar month) for display only.
  // Date fields show current month dates as display values but are not applied
  // to filtering until the user explicitly selects a date range.
  const initialPreset = computePresetDates('This Month');
  const [search, setSearch] = useState('');
  const [customer, setCustomer] = useState('');
  const [division, setDivision] = useState('');
  const [orderStatus, setOrderStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [dateRange, setDateRange] = useState('This Month');
  const [dateFrom, setDateFrom] = useState(initialPreset.from);
  const [dateTo, setDateTo] = useState(initialPreset.to);
  const [dateRangeExplicitlySelected, setDateRangeExplicitlySelected] = useState(false);
  const debouncedSearch = useDebouncedValue(search, 350);
  const debouncedCustomer = useDebouncedValue(customer, 350);

  const filtersRef = useRef({ search, customer, division, orderStatus, priority, dateRange, dateFrom, dateTo, dateRangeExplicitlySelected });
  filtersRef.current = { search, customer, division, orderStatus, priority, dateRange, dateFrom, dateTo, dateRangeExplicitlySelected };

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
  const [contextMenu, setContextMenu] = useState(null);
  const contextMenuRef = useRef(null);
  const [closingOrder, setClosingOrder] = useState(false);
  const [closureMessage, setClosureMessage] = useState('');
  const [closureEligibility, setClosureEligibility] = useState(null);
  const [checkingClosure, setCheckingClosure] = useState(false);
  const [orderMR, setOrderMR] = useState(null);
  const [orderMRs, setOrderMRs] = useState([]);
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
  const [timeline, setTimeline] = useState(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState(null);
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
      const { search: fSearch, customer: fCustomer, division: fDivision, orderStatus: fOrderStatus, priority: fPriority, dateRange: fDateRange, dateFrom: fDateFrom, dateTo: fDateTo, dateRangeExplicitlySelected } = filtersRef.current;
      const params = new URLSearchParams({ page: String(nextPage), limit: '20' });
      if (nextStatus && nextStatus !== 'All Orders') params.set('status', nextStatus);
      if (fSearch) params.set('search', fSearch);
      if (fCustomer) params.set('customer', fCustomer);
      if (fDivision) params.set('division', fDivision);
      if (fOrderStatus) params.set('orderStatus', fOrderStatus);
      if (fPriority) params.set('priority', fPriority);
      // Only send date filters if user has explicitly selected a date range
      if (dateRangeExplicitlySelected) {
        if (fDateRange) params.set('dateRange', fDateRange);
        if (fDateFrom) params.set('dateFrom', fDateFrom);
        if (fDateTo) params.set('dateTo', fDateTo);
      }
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

  // ---------- Filter handlers ----------
  const handleSearchChange = (value) => {
    setSearch(value);
    setPage(1);
  };

  const handleCustomerChange = (value) => {
    setCustomer(value);
    setPage(1);
  };

  const handleDivisionChange = (value) => {
    setDivision(value);
    setPage(1);
  };

  const handleOrderStatusChange = (value) => {
    setOrderStatus(value);
    setPage(1);
  };

  const handlePriorityChange = (value) => {
    setPriority(value);
    setPage(1);
  };

  const handleDateRangeChange = (range) => {
    const { from, to } = computePresetDates(range);
    setDateRange(range);
    setDateFrom(from);
    setDateTo(to);
    setDateRangeExplicitlySelected(true);
    setPage(1);
  };

  const handleDateChange = (key, value) => {
    if (key === 'dateFrom') setDateFrom(value);
    else setDateTo(value);
    // Manual date entry implies a custom range.
    if (dateRange !== 'Custom Date') setDateRange('Custom Date');
    setDateRangeExplicitlySelected(true);
    setPage(1);
  };

  const clearFilters = () => {
    const preset = computePresetDates('This Month');
    setSearch('');
    setCustomer('');
    setDivision('');
    setOrderStatus('');
    setPriority('');
    setDateRange('This Month');
    setDateFrom(preset.from);
    setDateTo(preset.to);
    setDateRangeExplicitlySelected(false);
    setPage(1);
  };

  const hasActiveFilters =
    Boolean(search) ||
    Boolean(customer) ||
    Boolean(division) ||
    Boolean(orderStatus) ||
    Boolean(priority) ||
    (dateRangeExplicitlySelected && (Boolean(dateRange) || Boolean(dateFrom) || Boolean(dateTo)));
  const activeFilterCount = [
    search,
    customer,
    division,
    orderStatus,
    priority,
    ...(dateRangeExplicitlySelected ? [dateRange, dateFrom, dateTo] : []),
  ].filter(Boolean).length;

  // Loads the Material Requests for this order (if any). `orderMR` stays the
  // first active MR (drives the banner), `orderMRs` keeps every active MR so
  // the items table can show only genuinely assigned MRs per item.
  const loadOrderMR = useCallback(async (orderId) => {
    try {
      // Filter server-side so the payload only carries this order's MRs.
      const res = await fetch(`/api/material-requests?orderId=${encodeURIComponent(orderId)}`);
      const json = await res.json();
      if (!res.ok) return;
      const mrs = json.data || [];
      const forOrder = mrs.filter((mr) => mr.orderId === orderId && mr.status !== 'Cancelled');
      setOrderMRs(forOrder);
      setOrderMR(forOrder[0] || null);
    } catch (err) {
      console.error('Failed to load material requests:', err);
    }
  }, []);

  const loadTimeline = useCallback(async (orderId) => {
    setTimelineLoading(true);
    setTimelineError(null);
    setTimeline(null);
    try {
      const res = await fetch(`/api/orders/${orderId}/timeline`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load timeline');
      setTimeline(json.data);
    } catch (err) {
      setTimelineError(err.message);
    } finally {
      setTimelineLoading(false);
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
    setOrderMR(null);
    setOrderMRs([]);
    setMrActionMessage('');
    setTimeline(null);
    setTimelineError(null);
    try {
      let detail = await fetchOrderDetail(orderId);
      setSelectedOrder(orderId);

      // Auto stock check if not yet checked (fallback for orders created before
      // auto-check was added). includeDetail=1 returns the refreshed detail in
      // the same response, avoiding a second full order-detail round trip.
      const stockNotChecked = !(detail?.items?.some((item) => item.fulfillmentType && item.fulfillmentType.trim() !== ''));
      if (stockNotChecked && detail?.items?.length > 0) {
        try {
          const stockRes = await fetch(`/api/orders/${orderId}/check-stock?includeDetail=1`, { method: 'POST' });
          const stockJson = await stockRes.json();
          if (stockRes.ok) {
            setStockCheckMessage(`Auto-checked ${stockJson.itemsChecked} item(s), updated ${stockJson.itemsUpdated}. Stage: ${stockJson.newStage}`);
            detail = stockJson.data || (await fetchOrderDetail(orderId));
          }
        } catch {
          // Silently fail — user can manually check stock
        }
      }

      setOrderDetail(detail);
      setDetailError(null);

      // MR + timeline are independent of each other; load them concurrently
      // now that the detail/stock state is settled (each serves from cache).
      await Promise.all([loadOrderMR(orderId), loadTimeline(orderId)]);
    } catch (err) {
      setDetailError(err.message);
      setSelectedOrder(orderId);
      setOrderDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, [loadOrderMR, loadTimeline]);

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
      if (selectedOrder === orderId) {
        await loadOrderDetail(orderId);
      } else {
        await loadOrders();
      }
    } catch (err) {
      setCancelMessage(`Error: ${err.message}`);
    } finally {
      setCancellingOrder(false);
    }
  }, [loadOrderDetail, loadOrders, selectedOrder]);

  // Row right-click / ⋮ menu — Cancel Order only (no workflow buttons on Order page)
  const openContextMenu = useCallback((event, orderId) => {
    event.preventDefault();
    event.stopPropagation();
    const MENU_WIDTH = 150;
    const MENU_HEIGHT = 44;
    const PAD = 8;
    const x = Math.min(event.clientX, window.innerWidth - MENU_WIDTH - PAD);
    const y = Math.min(event.clientY, window.innerHeight - MENU_HEIGHT - PAD);
    setContextMenu({ orderId, x: Math.max(PAD, x), y: Math.max(PAD, y) });
  }, []);

  useEffect(() => {
    if (!contextMenu) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const onMouseDown = (e) => {
      if (contextMenuRef.current && contextMenuRef.current.contains(e.target)) return;
      setContextMenu(null);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [contextMenu]);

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
    setClosureMessage('');
    setClosureEligibility(null);
    setOrderMR(null);
    setOrderMRs([]);
    setMrActionMessage('');
    setCancelMessage('');
    setItemModalOpen(false);
    setEditingItem(null);
    setItemForm({ partNo: '', requiredQty: '' });
    setItemError('');
    setTimeline(null);
    setTimelineError(null);
  }, []);

  // Synchronization is intentionally NOT run on mount. Converting Won
  // customers into orders (and repairing missing Order Values) is an explicit
  // user action via the "Sync from Customers (Won)" button below; the Orders
  // list loads once on mount and refreshes after a successful manual sync.
  useEffect(() => {
    pageRef.current = page;
    tabRef.current = activeTab;
  }, [page, activeTab]);

  useEffect(() => {
    loadOrders(page, activeTab);
  }, [page, activeTab, loadOrders, debouncedSearch, debouncedCustomer, division, orderStatus, priority, dateRange, dateFrom, dateTo, dateRangeExplicitlySelected]);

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

  // Fix G: Check if stock was actually checked — fulfillmentType is only populated by checkOrderStock/recheckStock
  const hasStockBeenChecked = orderDetail?.summary?.stockChecked ?? (orderDetail?.items?.some((item) => item.fulfillmentType && item.fulfillmentType.trim() !== '') ?? false);
  const allItemsFullyAvailable = orderDetail?.summary?.allItemsFullyAvailable ?? false;
  const stockStatusText = orderDetail?.summary?.hasShortage
    ? 'Material Required'
    : allItemsFullyAvailable
      ? 'Full Stock'
      : hasStockBeenChecked
        ? 'Partial Stock'
        : 'Pending Stock Check';

  const lifecycleStatus = orderDetail?.order?.orderStatus || '';
  const lifecycleTerminal = isTerminal(lifecycleStatus);
  const invoiceableQty = orderDetail?.summary?.invoiceableQty ?? 0;
  const canInvoiceStatus = INVOICEABLE_STATUSES.has(lifecycleStatus);
  const canMRStatus = PRE_INVOICE_STATUSES.has(lifecycleStatus);
  const nextAction = orderPageNextAction(lifecycleStatus);
  const existingInvoice = orderDetail?.invoice || null;

  const { moduleAccess } = useSession();
  const user = { role, moduleAccess };
  const can = (action) => moduleCanAct(action, user);
  const showCreateInvoice = canInvoiceStatus && hasStockBeenChecked && invoiceableQty > 0 && can('createInvoice');
  const showCreateMR = canMRStatus && orderDetail?.summary?.hasShortage && can('createMR');
  const showInvoiceInfo = !!existingInvoice && (lifecycleStatus === LIFECYCLE.INVOICE || !!invoiceableQty || canInvoiceStatus);
  const canCancelRow = can('cancelOrder');
  const canEditItems = !lifecycleTerminal;

  // Fix ISSUE 2: Closure only relevant after stock has been checked and items are ready
  // (gating now derives from stock state + master status, not the removed Stage column)
  const canShowClosure = orderDetail?.order &&
    !lifecycleTerminal &&
    lifecycleStatus !== LIFECYCLE.INVOICE &&
    lifecycleStatus !== LIFECYCLE.PAYMENT &&
    lifecycleStatus !== LIFECYCLE.DISPATCH &&
    lifecycleStatus !== LIFECYCLE.DELIVERY &&
    hasStockBeenChecked &&
    !orderDetail?.summary?.hasShortage;

  /**
   * Resolves the MR genuinely assigned to a specific order item:
   *  1. a part-level MR row that references this exact Order Item ID
   *     (legacy part-level MRs), or one matching the same Part No on this order;
   *  2. the order-level MR — by design it covers this order's SHORT items only.
   * Anything else renders as "—" — placeholders or unrelated users never show.
   */
  const mrForItem = (item) => {
    if (!orderMRs.length || !item) return null;
    const byItemId = orderMRs.find(
      (mr) => mr.orderItemId && mr.orderItemId === item.orderItemId
    );
    if (byItemId) return byItemId;
    const byPartNo = orderMRs.find(
      (mr) => !mr.orderItemId && mr.partNo && mr.partNo === item.partNo
    );
    if (byPartNo) return byPartNo;
    if ((item.shortQty || 0) > 0) {
      return orderMRs.find((mr) => mr.isOrderLevel || (!mr.orderItemId && !mr.partNo)) || null;
    }
    return null;
  };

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
          onClick={() => setShowFilters(!showFilters)}
          className={cn(
            'flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors',
            showFilters || hasActiveFilters
              ? 'bg-[#2F6FEB] text-white hover:bg-[#2560cf]'
              : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50'
          )}
        >
          <Filter size={14} />
          Filters
          {hasActiveFilters && (
            <span className="ml-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/25 px-1 text-[10px] font-semibold">
              {activeFilterCount}
            </span>
          )}
        </button>
      </div>

      {/* Filters panel */}
      {showFilters && (
        <div className="card p-4">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-medium text-slate-700">Filter orders</h3>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="flex items-center gap-1 text-xs font-medium text-rose-600 transition-colors hover:text-rose-700"
              >
                <X size={12} />
                Clear all
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-6">
          <div className="sm:col-span-3">
            <label className="mb-1 block text-xs text-slate-500">Search orders</label>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Order ID, Order Number, Customer ID..."
                value={search}
                onChange={(e) => handleSearchChange(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs pl-9 text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setPage(1);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <p className="mt-1 text-[10px] text-slate-400">Searches order ID, order number, customer ID (case-insensitive, partial match)</p>
          </div>

          <div className="sm:col-span-3">
            <label className="mb-1 block text-xs text-slate-500">Customer</label>
            <div className="relative">
              <input
                type="text"
                placeholder="Search customer name..."
                value={customer}
                onChange={(e) => handleCustomerChange(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              />
              {customer && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomer('');
                    setPage(1);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <p className="mt-1 text-[10px] text-slate-400">Search by customer name (partial, case-insensitive)</p>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-500">Date Range</label>
            <select
              value={dateRange}
              onChange={(e) => handleDateRangeChange(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
            >
              {DATE_RANGE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">Date From</label>
            <input
              type="date"
              disabled={dateRange !== '' && dateRange !== 'Custom Date'}
              value={dateFrom}
              onChange={(e) => handleDateChange('dateFrom', e.target.value)}
              className={cn(
                'w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15',
                (dateRange !== '' && dateRange !== 'Custom Date') ? 'bg-slate-50 text-slate-400' : ''
              )}
            />
            <span className="text-[10px] text-slate-400">{dateFrom ? toDMY(dateFrom) : '—'}</span>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">Date To</label>
            <input
              type="date"
              disabled={dateRange !== '' && dateRange !== 'Custom Date'}
              value={dateTo}
              onChange={(e) => handleDateChange('dateTo', e.target.value)}
              className={cn(
                'w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15',
                (dateRange !== '' && dateRange !== 'Custom Date') ? 'bg-slate-50 text-slate-400' : ''
              )}
            />
            <span className="text-[10px] text-slate-400">{dateTo ? toDMY(dateTo) : '—'}</span>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">Division</label>
            <select
              value={division}
              onChange={(e) => handleDivisionChange(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
            >
              <option value="">All Divisions</option>
              {pagination?.filterOptions?.divisions?.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">Order Status</label>
            <select
              value={orderStatus}
              onChange={(e) => handleOrderStatusChange(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
            >
              <option value="">All Statuses</option>
              {LIFECYCLE_TABS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">Priority</label>
            <select
              value={priority}
              onChange={(e) => handlePriorityChange(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
            >
              <option value="">All Priorities</option>
              {pagination?.filterOptions?.priorities?.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
      )}

      {/* Active filters chip (shown when filters are active) */}
      {hasActiveFilters && (
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="font-semibold text-slate-700">Active filters:</span>
          {dateRangeExplicitlySelected && dateRange !== 'Custom Date' && dateRange && <span className="font-medium text-slate-900">{dateRange}</span>}
          {dateRangeExplicitlySelected && dateRange === 'Custom Date' && (
            <span className="font-medium text-slate-900">
              {dateFrom ? toDMY(dateFrom) : '—'} → {dateTo ? toDMY(dateTo) : '—'}
            </span>
          )}
          {search && <span>· Search: "{search}"</span>}
          {customer && <span>· Customer: "{customer}"</span>}
          {division && <span>· Division: "{division}"</span>}
          {orderStatus && <span>· Status: "{orderStatus}"</span>}
          {priority && <span>· Priority: "{priority}"</span>}
        </div>
      )}

      {error ? (
        <ErrorState message={error} onRetry={() => loadOrders()} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={10} />
        </div>
      ) : !orders || orders.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title={activeTab === 'All Orders' ? 'No orders yet' : `No orders in "${activeTab}"`}
            description={
              activeTab === 'Material Required'
                ? 'Orders with material shortage appear here.'
                : 'Orders are created automatically from Customers records with Order Status = Won.'
            }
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
                <th className="px-4 py-3">Expected Delivery</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {orders.map((order) => (
                <tr
                  key={order.orderId}
                  className="hover:bg-slate-50 cursor-pointer"
                  onClick={() => loadOrderDetail(order.orderId)}
                  onContextMenu={(e) => openContextMenu(e, order.orderId)}
                >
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
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {order.expectedDeliveryDate ? formatDisplayDate(order.expectedDeliveryDate) : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      aria-label="Row actions"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        openContextMenu(
                          {
                            preventDefault: () => {},
                            stopPropagation: () => {},
                            clientX: rect.right,
                            clientY: rect.bottom,
                          },
                          order.orderId
                        );
                      }}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                    >
                      <MoreVertical size={16} />
                    </button>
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
                    <p className="text-xs text-slate-500">Lifecycle Status</p>
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(orderDetail.order.orderStatus))}>
                      {orderDetail.order.orderStatus}
                    </span>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Next Action</p>
                    <span className="font-medium text-slate-700">{nextAction || '—'}</span>
                  </div>
                </div>

                {/* Fulfillment progress (partial batches) */}
                {orderDetail.summary && (
                  <div className="px-4 sm:px-6 py-3 border-b border-slate-200 bg-white grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                    <div className="text-center p-2 bg-blue-50 rounded-lg">
                      <p className="text-[10px] text-blue-700">Invoiced</p>
                      <p className="font-bold text-blue-900">{formatNumber(orderDetail.summary.totalInvoiced || 0)}</p>
                    </div>
                    <div className="text-center p-2 bg-indigo-50 rounded-lg">
                      <p className="text-[10px] text-indigo-700">Dispatched</p>
                      <p className="font-bold text-indigo-900">{formatNumber(orderDetail.summary.totalDispatched || 0)}</p>
                    </div>
                    <div className="text-center p-2 bg-teal-50 rounded-lg">
                      <p className="text-[10px] text-teal-700">Delivered</p>
                      <p className="font-bold text-teal-900">{formatNumber(orderDetail.summary.totalDelivered || 0)}</p>
                    </div>
                    <div className="text-center p-2 bg-amber-50 rounded-lg">
                      <p className="text-[10px] text-amber-700">Invoiceable Now</p>
                      <p className="font-bold text-amber-900">{formatNumber(invoiceableQty)}</p>
                    </div>
                  </div>
                )}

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

                {/* Order Tracking Timeline */}
                <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-white">
                  <h4 className="text-sm font-medium text-slate-800 mb-3">Order Tracking</h4>
                  <TrackerTimeline
                    timeline={timeline}
                    loading={timelineLoading}
                    error={timelineError}
                    onRetry={() => selectedOrder && loadTimeline(selectedOrder)}
                    layout="auto"
                  />
                </div>

                {/* Material Required — ONE order-level Create MR action */}
                {(showCreateMR || orderMR) && (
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

                {/* Lifecycle next action — Create Invoice (full or partial available qty) */}
                {showCreateInvoice && (
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-emerald-50">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-emerald-800">
                          {allItemsFullyAvailable ? 'All items are Ready for billing' : `Invoice available qty: ${formatNumber(invoiceableQty)} (partial fulfillment)`}
                        </p>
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

                {/* Invoice created (read-only info) — no Send to Payment on Order page */}
                {showInvoiceInfo && (
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-blue-50">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-blue-800">
                          Invoice Created / {existingInvoice?.invoiceNumber || existingInvoice?.invoiceId || ''}
                        </p>
                        <p className="text-xs text-blue-600">
                          Order Status: {lifecycleStatus || '—'}
                          {' · '}
                          Waiting for Invoice Department
                          {invoiceableQty > 0 ? ` · Remaining invoiceable qty: ${formatNumber(invoiceableQty)}` : ''}
                        </p>
                      </div>
                    </div>
                    {invoiceMessage && (
                      <p className={`mt-2 rounded-lg px-3 py-2 text-xs font-medium ${invoiceMessage.startsWith('Error') ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                        {invoiceMessage}
                      </p>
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

                {/* Items Table */}
                <div className="px-4 sm:px-6 py-4">
                  {orderDetail.items.length === 0 ? (
                    <div className="text-center py-6">
                      <EmptyState title="No items" description="This order has no line items." />
                      {canEditItems && (
                      <button
                        type="button"
                        onClick={openAddItem}
                        className="mt-3 flex items-center gap-1.5 mx-auto px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                      >
                        <Plus size={14} />
                        Add First Item
                      </button>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="font-medium text-slate-800">Order Items ({orderDetail.items.length})</h4>
                        <div className="flex items-center gap-2">
                          {canEditItems && (
                          <button
                            type="button"
                            onClick={openAddItem}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                          >
                            <Plus size={14} />
                            Add Item
                          </button>
                          )}
                          {canEditItems && (!hasStockBeenChecked ? (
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
                          ))}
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
                              const itemMR = mrForItem(item);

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
                                    {itemMR ? (
                                      <div className="flex items-center gap-1 sm:gap-2">
                                        <span className="text-[10px] sm:text-[11px] font-medium text-slate-600">MR</span>
                                        <span className="text-[9px] sm:text-[10px] text-slate-500 hidden sm:inline">{itemMR.mrId}</span>
                                      </div>
                                    ) : (
                                      <span className="text-[10px] sm:text-[11px] text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="px-2 sm:px-4 py-3">
                                    {canEditItems ? (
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
                                    ) : (
                                      <span className="text-[10px] text-slate-400">View only</span>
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

      {/* Row context menu — Cancel Order only (no workflow buttons on Order page) */}
      {contextMenu && createPortal(
        <div
          ref={contextMenuRef}
          role="menu"
          className="fixed z-[60] min-w-[9rem] rounded-lg border border-slate-200 bg-white py-1 shadow-xl"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {canCancelRow ? (
            <button
              type="button"
              role="menuitem"
              disabled={cancellingOrder}
              onClick={() => {
                const orderId = contextMenu.orderId;
                setContextMenu(null);
                handleCancelOrder(orderId);
              }}
              className="flex w-full items-center px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50 disabled:opacity-60"
            >
              {cancellingOrder ? 'Cancelling…' : 'Cancel Order'}
            </button>
          ) : (
            <span className="block px-3 py-2 text-sm text-slate-400">No actions</span>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
