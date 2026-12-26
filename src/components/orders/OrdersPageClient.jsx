'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { RefreshCw, CheckCircle, AlertCircle, Loader2, Eye, Package, FileText, RotateCw, Plus, Pencil, Trash2, MoreVertical, Search, Filter, X, Calendar, ArrowRightLeft, Building2 } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import Pagination from '@/components/tables/Pagination';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { LIFECYCLE, LIFECYCLE_TABS, LIFECYCLE_BADGE_CLASS, normalizeLifecycle, moduleCanAct, isTerminal, INVOICEABLE_STATUSES, PRE_INVOICE_STATUSES } from '@/lib/orders/orderLifecycle';
import TrackerTimeline from './TrackerTimeline';
import TransferReservationModal from './TransferReservationModal';

import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { computePresetDates } from '@/lib/utils/datePresets';

// Single master Order Lifecycle Status for initial order intake & stock checking stage
const STATUS_TABS = ['All Active', 'Available', 'Material Required', 'Cancelled'];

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
  const router = useRouter();
  const { role } = useSession();
  const [orders, setOrders] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All Orders');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);
  const [stageCounts, setStageCounts] = useState(null);
  const [showFilters, setShowFilters] = useState(false);
  const [outstandingModalData, setOutstandingModalData] = useState(null);
  const [invoiceWarningModal, setInvoiceWarningModal] = useState(null);

  // ---------- Filter state ----------
  const [search, setSearch] = useState('');
  const [customer, setCustomer] = useState('');
  const [salesPerson, setSalesPerson] = useState('');
  const [division, setDivision] = useState('');
  const [orderStatus, setOrderStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [quickFilter, setQuickFilter] = useState('all');
  const [filterOptions, setFilterOptions] = useState({ customers: [], divisions: [], salesPersons: [] });

  const handleQuickFilterChange = (filterKey) => {
    setQuickFilter(filterKey);
    setPage(1);
    let targetTab = 'All Orders';
    if (filterKey === 'materialRequired') {
      targetTab = 'Material Required';
    } else if (filterKey === 'available') {
      targetTab = 'Material Available';
    } else if (filterKey === 'orderToCompany') {
      targetTab = 'Order to Company';
    }
    setActiveTab(targetTab);
  };

  // Restore filter state from sessionStorage on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('O2D_STATE_orders');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.search !== undefined) setSearch(parsed.search);
        if (parsed.customer !== undefined) setCustomer(parsed.customer);
        if (parsed.salesPerson !== undefined) setSalesPerson(parsed.salesPerson);
        if (parsed.division !== undefined) setDivision(parsed.division);
        if (parsed.orderStatus !== undefined) setOrderStatus(parsed.orderStatus);
        if (parsed.priority !== undefined) setPriority(parsed.priority);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.quickFilter !== undefined) {
          setQuickFilter(parsed.quickFilter);
        } else if (parsed.activeTab) {
          if (parsed.activeTab === 'Material Required') setQuickFilter('materialRequired');
          else if (parsed.activeTab === 'Material Available' || parsed.activeTab === 'Available') setQuickFilter('available');
          else if (parsed.activeTab === 'Order to Company') setQuickFilter('orderToCompany');
          else setQuickFilter('all');
        }
        if (parsed.activeTab !== undefined) setActiveTab(parsed.activeTab);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
  }, []);

  const navigateToOrderDetail = (orderId) => {
    try {
      sessionStorage.setItem('O2D_STATE_orders', JSON.stringify({
        page,
        activeTab,
        quickFilter,
        search,
        customer,
        salesPerson,
        division,
        orderStatus,
        priority,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/orders/${orderId}`);
  };

  const debouncedSearch = useDebouncedValue(search, 350);

  const filtersRef = useRef({ search: debouncedSearch, customer, salesPerson, division, orderStatus, priority, dateRange, dateFrom, dateTo });
  filtersRef.current = { search: debouncedSearch, customer, salesPerson, division, orderStatus, priority, dateRange, dateFrom, dateTo };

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
  const [transferModalOpen, setTransferModalOpen] = useState(false);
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
      const { search: fSearch, customer: fCustomer, salesPerson: fSalesPerson, division: fDivision, orderStatus: fOrderStatus, priority: fPriority, dateRange: fDateRange, dateFrom: fDateFrom, dateTo: fDateTo } = filtersRef.current;
      const params = new URLSearchParams({ page: String(nextPage), limit: '20' });
      if (nextStatus === 'All Active' || nextStatus === 'All Orders' || nextStatus === 'Active Orders') {
        params.set('status', 'active');
      } else if (nextStatus === 'Available' || nextStatus === 'Material Available') {
        params.set('status', 'available');
      } else if (nextStatus === 'Material Required') {
        params.set('status', 'material required');
      } else if (nextStatus === 'Order to Company' || nextStatus === 'order to company') {
        params.set('status', 'order to company');
      } else if (nextStatus) {
        params.set('status', nextStatus);
      }
      if (fSearch) params.set('search', fSearch);
      if (fCustomer) params.set('customer', fCustomer);
      if (fSalesPerson) params.set('salesPerson', fSalesPerson);
      if (fDivision) params.set('division', fDivision);
      if (fOrderStatus) params.set('orderStatus', fOrderStatus);
      if (fPriority) params.set('priority', fPriority);
      if (fDateRange) params.set('dateRange', fDateRange);
      if (fDateFrom) params.set('dateFrom', fDateFrom);
      if (fDateTo) params.set('dateTo', fDateTo);
      const res = await fetch(`/api/orders?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load orders');
      if (seq !== reqSeqRef.current) return;
      setOrders(json.data || []);
      setPagination(json.pagination || null);
      if (json.stageCounts) {
        setStageCounts(json.stageCounts);
      }
      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
          divisions: json.filterOptions.divisions || [],
          salesPersons: json.filterOptions.salesPersons || [],
        });
      }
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
    if (range === 'All' || range === 'All Time') {
      setDateRange('All');
      setDateFrom('');
      setDateTo('');
    } else if (range === 'Custom Date Range' || range === 'Custom Date') {
      setDateRange('Custom Date Range');
    } else {
      const { from, to } = computePresetDates(range);
      setDateRange(range);
      setDateFrom(from);
      setDateTo(to);
    }
    setPage(1);
  };

  const handleDateChange = (key, value) => {
    if (key === 'dateFrom') setDateFrom(value);
    else setDateTo(value);
    if (dateRange !== 'Custom Date Range') setDateRange('Custom Date Range');
    setPage(1);
  };

  const clearFilters = () => {
    setSearch('');
    setCustomer('');
    setSalesPerson('');
    setDivision('');
    setOrderStatus('');
    setPriority('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setQuickFilter('all');
    setActiveTab('All Orders');
    setPage(1);
  };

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
      window.location.assign(`/orders/material-requests/${encodeURIComponent(targetMrId)}`);
    } catch (err) {
      setMrActionMessage(`Error: ${err.message}`);
    } finally {
      setCreatingMR(false);
    }
  }, []);

  const handleCreateInvoice = useCallback(async (orderId, confirmPreviousOutstanding = false) => {
    const isConfirmed = confirmPreviousOutstanding === true;
    if (!isConfirmed && !window.confirm('Create an invoice for this order?')) {
      return;
    }
    setCreatingInvoice(true);
    setInvoiceMessage('');
    try {
      const res = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, confirmPreviousOutstanding: isConfirmed }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.requiresConfirmation) {
          setInvoiceWarningModal(json);
          return;
        }
        if (json.existingInvoiceId) {
          setInvoiceMessage(`Invoice already exists: ${json.existingInvoiceNumber || json.existingInvoiceId}`);
        } else {
          throw new Error(json.error || 'Failed to create invoice');
        }
      } else {
        setInvoiceMessage(`Invoice created: ${json.invoiceNumber}`);
        setInvoiceWarningModal(null);
        await loadOrders();
        if (selectedOrder === orderId) {
          await loadOrderDetail(orderId);
        }
      }
    } catch (err) {
      setInvoiceMessage(`Error: ${err.message}`);
    } finally {
      setCreatingInvoice(false);
    }
  }, [loadOrderDetail, loadOrders, selectedOrder]);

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
  }, [page, activeTab, loadOrders, debouncedSearch, customer, salesPerson, division, orderStatus, priority, dateRange, dateFrom, dateTo]);

  const autoCheckAttemptedRef = useRef(new Set());

  // Automatically trigger near real-time stock checking for any visible orders in "Pending Check" state
  useEffect(() => {
    if (!orders || orders.length === 0) return;

    const pendingOrders = orders.filter((ord) => {
      const isPending =
        ord.materialAvailabilityStatus === 'Pending Check' ||
        ord.materialAvailabilityStatus === 'Stock Check Pending' ||
        (ord.pendingItemsCount && ord.pendingItemsCount > 0 && !ord.hasShortage);
      return isPending && !autoCheckAttemptedRef.current.has(ord.orderId) && !checkingStockMap[ord.orderId];
    });

    if (pendingOrders.length === 0) return;

    pendingOrders.forEach(async (ord) => {
      const oid = ord.orderId;
      autoCheckAttemptedRef.current.add(oid);
      setCheckingStockMap((prev) => ({ ...prev, [oid]: true }));

      try {
        const res = await fetch(`/api/orders/${oid}/check-stock`, { method: 'POST' });
        const json = await res.json();
        if (res.ok && json.success) {
          setOrders((prev) =>
            prev.map((o) =>
              o.orderId === oid
                ? {
                    ...o,
                    hasShortage: json.hasShortage,
                    materialAvailabilityStatus: json.materialAvailabilityStatus || (json.hasShortage ? 'Material Required' : 'Available'),
                    orderStatus: json.newStatus || o.orderStatus,
                    pendingItemsCount: 0,
                  }
                : o
            )
          );
        }
      } catch (err) {
        console.warn(`[OrdersPage] Auto background stock check failed for ${oid}:`, err);
      } finally {
        setCheckingStockMap((prev) => ({ ...prev, [oid]: false }));
      }
    });
  }, [orders, checkingStockMap, loadOrders]);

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
      {role === 'Admin' && (
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={() => setTransferModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 hover:text-blue-600 transition shadow-sm"
          >
            <ArrowRightLeft className="w-3.5 h-3.5 text-blue-600" />
            <span>Transfer Reserved Stock</span>
          </button>
        </div>
      )}

      <CommonFilterBar
        showFilterButton={false}
        quickFilter={quickFilter}
        onQuickFilterChange={handleQuickFilterChange}
        search={search}
        onSearchChange={(val) => { setSearch(val); setPage(1); }}
        searchPlaceholder="Advanced Search: Customer Name, Order ID/PO, Quotation No, Division, Value..."
        dateRange={dateRange}
        onDateRangeChange={handleDateRangeChange}
        dateFrom={dateFrom}
        onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
        dateTo={dateTo}
        onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
        dropdowns={[
          { key: 'customer', label: 'Customer', value: customer, onChange: (val) => { setCustomer(val); setPage(1); }, options: filterOptions.customers },
          { key: 'salesPerson', label: 'Sales Exec', value: salesPerson, onChange: (val) => { setSalesPerson(val); setPage(1); }, options: filterOptions.salesPersons },
          { key: 'division', label: 'Division', value: division, onChange: (val) => { setDivision(val); setPage(1); }, options: filterOptions.divisions },
        ]}
        onClearFilters={clearFilters}
        onApplyFilters={() => loadOrders(1)}
        onRefresh={() => loadOrders(page)}
        loading={loading}
      />

      {error ? (
        <ErrorState message={error} onRetry={() => loadOrders()} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={10} />
        </div>
      ) : !orders || orders.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title="No orders found"
            description={`Orders currently in ${activeTab} stage will appear here.`}
          />
        </div>
      ) : (
        <div className="table-shell overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200/80 text-sm dark:divide-slate-800">
              <thead>
                <tr className="bg-slate-50/90 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:bg-slate-800/80 dark:text-slate-400 border-b border-slate-200/80 dark:border-slate-800">
                  <th className="px-4 py-3.5">
                    <span className="flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      Customer
                    </span>
                  </th>
                  <th className="px-4 py-3.5">
                    <span className="flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      Division
                    </span>
                  </th>
                  <th className="px-4 py-3.5">
                    <span className="flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      Quotation No
                    </span>
                  </th>

                  <th className="px-4 py-3.5">
                    <span className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
                      Order Date
                    </span>
                  </th>
                  <th className="px-4 py-3.5 text-left">Order Value</th>
                  <th className="px-4 py-3.5 text-left">Pre Payment</th>
                  <th className="px-4 py-3.5">Material Availability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800/60 dark:bg-slate-900">
                {orders.map((order) => {
                  const outstandingInfo = order.previousOutstanding || { status: 'NEW_CUSTOMER' };
                  const isPostPayment = ['dispatch', 'delivery', 'delivered', 'cancelled', 'closed'].includes((order.orderStatus || '').toLowerCase());
                  const custName = order.customerName || '—';
                  const firstLetter = custName !== '—' ? custName.charAt(0).toUpperCase() : '?';

                  return (
                    <tr
                      key={order.orderId}
                      className="group hover:bg-indigo-50/40 dark:hover:bg-slate-800/50 transition-colors duration-150 cursor-pointer"
                      onClick={() => navigateToOrderDetail(order.orderId)}
                      onContextMenu={(e) => openContextMenu(e, order.orderId)}
                    >
                      {/* Customer */}
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <div className="inline-grid h-7 w-7 shrink-0 place-items-center leading-none rounded-full bg-indigo-50 text-indigo-700 font-bold text-xs ring-1 ring-indigo-200/60 dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-800">
                            {firstLetter}
                          </div>
                          <span className="font-semibold text-slate-800 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors truncate max-w-[220px]" title={custName}>
                            {custName}
                          </span>
                        </div>
                      </td>

                      {/* Division */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        {order.division ? (
                          <span className="inline-flex items-center rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800">
                            {order.division}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      {/* Quotation No */}
                      <td className="px-4 py-3.5">
                        {order.quotationNo ? (
                          <span className="inline-flex items-center rounded-md bg-slate-100/80 dark:bg-slate-800 px-2 py-0.5 text-xs font-mono font-medium text-slate-700 dark:text-slate-300 border border-slate-200/60 dark:border-slate-700">
                            {order.quotationNo}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>



                      {/* Order Date */}
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                        {order.orderDate ? formatDisplayDate(order.orderDate) : '—'}
                      </td>

                      {/* Order Value */}
                      <td className="whitespace-nowrap px-4 py-3.5 text-left font-mono font-bold text-slate-900 dark:text-slate-100 text-sm">
                        {formatCurrency(order.orderValue)}
                      </td>

                      {/* Pre Payment */}
                      <td className="whitespace-nowrap px-4 py-3.5 text-left">
                        {!isPostPayment ? (
                          outstandingInfo.status === 'PENDING' ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOutstandingModalData({
                                  customerName: order.customerName || 'Customer',
                                  currentOrderId: order.orderId,
                                  outstandingInfo,
                                });
                              }}
                              className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700 ring-1 ring-inset ring-rose-200 hover:bg-rose-100 hover:text-rose-800 transition shadow-2xs cursor-pointer dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800 dark:hover:bg-rose-900"
                              title="Click to view pre-payment unpaid orders breakdown"
                            >
                              <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                              <span>{formatCurrency(outstandingInfo.previousOutstanding || outstandingInfo.totalOutstanding)} Pending</span>
                            </button>
                          ) : outstandingInfo.status === 'PAYMENT_CLEAR' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800">
                              <CheckCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              Payment Clear
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:ring-slate-700">
                              New Customer
                            </span>
                          )
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      {/* Material Availability */}
                      {(() => {
                        const isEvaluating = !!checkingStockMap[order.orderId];
                        const isOtc = order.orderStatus === 'Order to Company' || order.materialAvailabilityStatus === 'Order to Company';
                        const isPending = !isOtc && (isEvaluating || order.materialAvailabilityStatus === 'Pending Check' || order.materialAvailabilityStatus === 'Stock Check Pending' || (order.pendingItemsCount > 0 && !order.hasShortage));
                        return (
                          <td
                            style={
                              isOtc
                                ? { backgroundColor: '#EDE9FE', color: '#5B21B6', fontWeight: '700' }
                                : order.hasShortage
                                  ? { backgroundColor: '#FEE2E2', color: '#991B1B', fontWeight: '700' }
                                  : isPending
                                    ? { backgroundColor: '#FEF3C7', color: '#92400E', fontWeight: '600' }
                                    : { backgroundColor: '#ECFDF5', color: '#065F46', fontWeight: '600' }
                            }
                            className={cn(
                              "px-4 py-3.5 whitespace-nowrap text-xs text-center border-x",
                              isOtc
                                ? "border-purple-200 dark:border-purple-900"
                                : order.hasShortage
                                  ? "border-red-200 dark:border-red-900"
                                  : isPending
                                    ? "border-amber-200 dark:border-amber-900"
                                    : "border-emerald-200 dark:border-emerald-900"
                            )}
                          >
                            <div className="flex flex-col items-center justify-center gap-0.5">
                              <div className="flex items-center gap-1.5 font-bold">
                                {isOtc ? (
                                  <Building2 size={14} className="text-purple-700 shrink-0" />
                                ) : order.hasShortage ? (
                                  <AlertCircle size={14} className="text-red-700 shrink-0" />
                                ) : isPending ? (
                                  <RefreshCw size={14} className="text-amber-700 shrink-0 animate-spin" />
                                ) : (
                                  <CheckCircle size={14} className="text-emerald-700 shrink-0" />
                                )}
                                <span>{isEvaluating ? 'Evaluating Stock...' : (isOtc ? 'Order to Company' : (order.materialAvailabilityStatus || (order.hasShortage ? 'Material Required' : isPending ? 'Pending Check' : 'Available')))}</span>
                              </div>
                              {order.totalRequiredQty > 0 && (
                                <div className="text-[10px] opacity-90 font-mono tracking-tight">
                                  Req: {order.totalRequiredQty} | Res: {order.totalReservedQty || 0} {order.hasShortage ? `| Short: ${order.totalShortQty || order.totalShort}` : ''}
                                </div>
                              )}
                              {order.mrId && (
                                <div className="text-[10px] opacity-90 font-mono font-bold text-purple-800 dark:text-purple-300">
                                  MR: {order.mrId}
                                </div>
                              )}
                            </div>
                          </td>
                        );
                      })()}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {pagination && (
            <Pagination
              pagination={{ ...pagination, pageSize: pagination.limit }}
              onPageChange={setPage}
            />
          )}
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

      {/* Customer Outstanding Breakdown Modal */}
      {outstandingModalData && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-2xs"
          onClick={() => setOutstandingModalData(null)}
        >
          <div
            className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 bg-slate-900 text-white">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <AlertCircle className="w-5 h-5 text-amber-400" />
                  Pre Payment Outstanding History
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Customer: <strong className="text-white">{outstandingModalData.customerName}</strong> | Current Order ID: <span className="font-mono text-amber-300">{outstandingModalData.currentOrderId}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOutstandingModalData(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Warning Alert Banner */}
            <div className="bg-amber-50 border-b border-amber-200 px-6 py-3 flex items-start gap-3 text-amber-900 text-xs">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>Outstanding Alert:</strong> This customer has{' '}
                <strong className="text-rose-700">{formatCurrency(outstandingModalData.outstandingInfo.totalOutstanding)}</strong> unpaid across{' '}
                <strong>{outstandingModalData.outstandingInfo.unpaidCount}</strong> previous order(s). Please verify payment status before processing further.
              </div>
            </div>

            {/* Modal Table Content */}
            <div className="p-6 max-h-[60vh] overflow-y-auto">
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
                      <th className="px-3.5 py-2.5">Previous Order ID</th>
                      <th className="px-3.5 py-2.5">Order Date</th>
                      <th className="px-3.5 py-2.5 text-left">Order Value</th>
                      <th className="px-3.5 py-2.5 text-left">Paid</th>
                      <th className="px-3.5 py-2.5 text-left">Outstanding</th>
                      <th className="px-3.5 py-2.5 text-left">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {outstandingModalData.outstandingInfo.orders.map((prevOrder) => (
                      <tr key={prevOrder.orderId} className="hover:bg-slate-50 transition">
                        <td
                          className="px-3.5 py-2.5 font-mono font-semibold text-blue-600 hover:underline cursor-pointer"
                          onClick={() => {
                            setOutstandingModalData(null);
                            navigateToOrderDetail(prevOrder.orderId);
                          }}
                          title="Click to view previous order details"
                        >
                          {prevOrder.orderId}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600">{prevOrder.orderDate ? formatDisplayDate(prevOrder.orderDate) : '—'}</td>
                        <td className="px-3.5 py-2.5 text-left font-medium text-slate-700">{formatCurrency(prevOrder.orderValue)}</td>
                        <td className="px-3.5 py-2.5 text-left text-emerald-600 font-medium">{formatCurrency(prevOrder.paidAmount)}</td>
                        <td className="px-3.5 py-2.5 text-left text-rose-600 font-bold">{formatCurrency(prevOrder.outstandingAmount)}</td>
                        <td className="px-3.5 py-2.5 text-left">
                          <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset', statusBadgeClass(prevOrder.orderStatus))}>
                            {prevOrder.orderStatus}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between px-6 py-4 bg-slate-50 border-t border-slate-200">
              <div className="text-xs text-slate-600">
                Total Previous Orders: <strong className="text-slate-900">{outstandingModalData.outstandingInfo.previousOrdersCount}</strong> | Unpaid: <strong className="text-rose-600">{outstandingModalData.outstandingInfo.unpaidCount}</strong>
              </div>
              <div className="flex items-center gap-4">
                <div className="text-right">
                  <span className="text-xs text-slate-500 block">Total Pre Payment Outstanding</span>
                  <span className="text-base font-bold text-rose-700">{formatCurrency(outstandingModalData.outstandingInfo.totalOutstanding)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setOutstandingModalData(null)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-900 transition cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Invoice Warning Modal for Customer Previous Payment Outstanding */}
      {invoiceWarningModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setInvoiceWarningModal(null)}
        >
          <div
            className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden border border-rose-200 dark:bg-slate-900 dark:border-rose-900/50"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 bg-rose-700 text-white">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <AlertCircle className="w-5 h-5 text-amber-300" />
                  PREVIOUS PAYMENT OUTSTANDING
                </h3>
                <p className="text-xs text-rose-100 mt-0.5">
                  Customer: <strong className="text-white">{invoiceWarningModal.customerName}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInvoiceWarningModal(null)}
                className="p-1 text-rose-200 hover:text-white rounded-lg hover:bg-rose-800 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Warning Message */}
            <div className="bg-rose-50 border-b border-rose-200 px-6 py-3.5 flex items-start gap-3 text-rose-900 text-xs dark:bg-rose-950/40 dark:border-rose-900/60 dark:text-rose-200">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <strong className="block text-sm text-rose-800 dark:text-rose-300 font-bold mb-0.5">
                  Previous Payment Outstanding Warning
                </strong>
                This customer has pending payment from previous orders. Please verify the outstanding amount before generating a new invoice.
              </div>
            </div>

            {/* Modal Content - Unpaid Orders List */}
            <div className="p-6 max-h-[55vh] overflow-y-auto space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 font-semibold">
                <span>Total Previous Outstanding:</span>
                <span className="text-base font-bold text-rose-600">
                  {formatCurrency(invoiceWarningModal.previousOutstanding)}
                </span>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                      <th className="px-3.5 py-2.5">Previous Order ID / Invoice</th>
                      <th className="px-3.5 py-2.5">Order Date</th>
                      <th className="px-3.5 py-2.5 text-left">Order / Invoice Value</th>
                      <th className="px-3.5 py-2.5 text-left">Payment Received</th>
                      <th className="px-3.5 py-2.5 text-left">Remaining Outstanding</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
                    {invoiceWarningModal.unpaidOrders && invoiceWarningModal.unpaidOrders.length > 0 ? (
                      invoiceWarningModal.unpaidOrders.map((po) => (
                        <tr key={po.orderId} className="hover:bg-slate-50 transition dark:hover:bg-slate-800/50">
                          <td className="px-3.5 py-2.5">
                            <div className="font-mono font-bold text-slate-900 dark:text-slate-100">{po.orderNumber || po.orderId}</div>
                            {po.invoiceNumber && (
                              <div className="text-[10px] text-slate-500 font-mono">Invoice: {po.invoiceNumber}</div>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-400">
                            {po.orderDate ? formatDisplayDate(po.orderDate) : '—'}
                          </td>
                          <td className="px-3.5 py-2.5 text-left font-medium text-slate-700 dark:text-slate-300">
                            {formatCurrency(po.orderValue || po.totalAmount)}
                          </td>
                          <td className="px-3.5 py-2.5 text-left text-emerald-600 font-medium dark:text-emerald-400">
                            {formatCurrency(po.verifiedPaid)}
                          </td>
                          <td className="px-3.5 py-2.5 text-left text-rose-600 font-bold dark:text-rose-400">
                            {formatCurrency(po.outstandingAmount)}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={5} className="px-4 py-4 text-left text-slate-500">
                          No individual order records found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-between px-6 py-4 bg-slate-50 border-t border-slate-200 dark:bg-slate-800/50 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setInvoiceWarningModal(null)}
                disabled={creatingInvoice}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetOrderId = invoiceWarningModal.orderId;
                  handleCreateInvoice(targetOrderId, true);
                }}
                disabled={creatingInvoice}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 transition shadow-sm cursor-pointer flex items-center gap-1.5"
              >
                {creatingInvoice && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Continue & Generate Invoice</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Transfer Reservation Modal */}
      <TransferReservationModal
        isOpen={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        onSuccess={() => loadOrders(page)}
      />
    </div>
  );
}
