'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RefreshCw,
  Filter,
  X,
  Package,
  Truck,
  FileText,
  DollarSign,
  CheckCircle,
  Clock,
  AlertCircle,
  ShoppingCart,
  ChevronRight,
  LayoutGrid,
  ChevronLeft,
  ArrowLeft,
} from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { LIFECYCLE_TABS } from '@/lib/orders/orderLifecycle';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import Pagination from '@/components/tables/Pagination';

// Single master Order Lifecycle Status — identical on every module page.
const STATUS_TABS = ['All', ...LIFECYCLE_TABS];

const DEFAULT_LIMIT = 20;

// ---------------------------------------------------------------------------
// Date helpers (ISO YYYY-MM-DD <-> DD-MM-YYYY display)
// ---------------------------------------------------------------------------

/** Converts an ISO date (YYYY-MM-DD) to DD-MM-YYYY for display. */
export function toDMY(iso) {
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

const DATE_RANGE_OPTIONS = [
  'This Month',
  'Today',
  'This Week',
  'This Year',
  'Last Month',
  'Last Year',
  'Custom Date',
];

// ---------------------------------------------------------------------------
// Card definitions (metrics preserved exactly from the existing dashboard)
// ---------------------------------------------------------------------------

const CARDS = [
  { key: 'totalOrders', label: 'Total Orders', icon: Package, color: 'bg-blue-50 text-blue-600', recordType: 'orders' },
  { key: 'pendingOrders', label: 'Pending Orders', icon: Clock, color: 'bg-amber-50 text-amber-600', recordType: 'orders' },
  { key: 'ordersReadyForBilling', label: 'Ready for Billing', icon: FileText, color: 'bg-emerald-50 text-emerald-600', recordType: 'orders' },
  { key: 'materialRequired', label: 'Material Required', icon: AlertCircle, color: 'bg-rose-50 text-rose-600', recordType: 'orders' },
  { key: 'pendingMRs', label: 'Pending MRs', icon: ShoppingCart, color: 'bg-violet-50 text-violet-600', recordType: 'mrs' },
  { key: 'pendingInvoices', label: 'Pending Invoices', icon: FileText, color: 'bg-blue-50 text-blue-600', recordType: 'invoices' },
  { key: 'outstandingPayments', label: 'Outstanding Payments', icon: DollarSign, color: 'bg-amber-50 text-amber-600', recordType: 'invoices' },
  { key: 'readyForDispatch', label: 'Ready for Dispatch', icon: Truck, color: 'bg-cyan-50 text-cyan-600', recordType: 'orders' },
  { key: 'dispatchedOrders', label: 'Dispatched Orders', icon: Truck, color: 'bg-blue-50 text-blue-600', recordType: 'orders' },
  { key: 'deliveredOrders', label: 'Delivered Orders', icon: CheckCircle, color: 'bg-emerald-50 text-emerald-600', recordType: 'orders' },
  { key: 'pendingDeliveries', label: 'Pending Deliveries', icon: Package, color: 'bg-cyan-50 text-cyan-600', recordType: 'orders' },
  { key: 'closedOrders', label: 'Closed Orders', icon: CheckCircle, color: 'bg-slate-100 text-slate-600', recordType: 'orders' },
  { key: 'totalOrderValue', label: 'Total Order Value', icon: DollarSign, color: 'bg-emerald-50 text-emerald-600', recordType: 'orders' },
];

const CARD_LABELS = {
  totalOrders: 'Total Orders',
  pendingOrders: 'Pending Orders',
  ordersReadyForBilling: 'Ready for Billing',
  materialRequired: 'Material Required',
  pendingMRs: 'Pending Material Requests',
  pendingInvoices: 'Pending Invoices',
  outstandingPayments: 'Outstanding Payments',
  readyForDispatch: 'Ready for Dispatch',
  dispatchedOrders: 'Dispatched Orders',
  deliveredOrders: 'Delivered Orders',
  pendingDeliveries: 'Pending Deliveries',
  closedOrders: 'Closed Orders',
  totalOrderValue: 'Total Order Value',
};

// Pipeline colours are presentation-only; the stage values come from the API
// so every order is counted in exactly one bucket.
const PIPELINE_COLORS = {
  Orders: 'bg-blue-500',
  Processing: 'bg-amber-500',
  'Ready for Billing': 'bg-emerald-500',
  MRs: 'bg-violet-500',
  Invoice: 'bg-blue-500',
  Dispatch: 'bg-cyan-500',
  'Pending Deliveries': 'bg-teal-500',
  Delivered: 'bg-emerald-500',
  Closed: 'bg-slate-500',
};

const CARD_DATE_BASIS = {
  totalOrders: 'Order Date',
  pendingOrders: 'Order Date',
  ordersReadyForBilling: 'Order Date',
  materialRequired: 'Order Date',
  readyForDispatch: 'Order Date',
  dispatchedOrders: 'Order Date',
  deliveredOrders: 'Order Date',
  pendingDeliveries: 'Order Date',
  closedOrders: 'Order Date',
  totalOrderValue: 'Order Date',
  pendingMRs: 'MR Request Date',
  pendingInvoices: 'Invoice Date',
  outstandingPayments: 'Invoice Date',
};

// Detail-table columns per record type.
const DETAIL_COLUMNS = {
  orders: [
    { key: 'customerName', label: 'Customer' },
    { key: 'orderDate', label: 'Order Date', format: 'date' },
    { key: 'totalOrderAmount', label: 'Order Value', format: 'currency' },
    { key: 'orderStatus', label: 'Status' },
    { key: 'expectedDeliveryDate', label: 'Expected Delivery', format: 'date' },
  ],
  mrs: [
    { key: 'requestDate', label: 'Request Date', format: 'date' },
    { key: 'orderDate', label: 'Order Date', format: 'date' },
    { key: 'status', label: 'Status' },
  ],
  invoices: [
    { key: 'invoiceDate', label: 'Invoice Date', format: 'date' },
    { key: 'totalInvoiceAmount', label: 'Total Amount', format: 'currency' },
    { key: 'verifiedPaidAmount', label: 'Paid', format: 'currency' },
    { key: 'outstanding', label: 'Balance', format: 'currency' },
    { key: 'invoiceStatus', label: 'Status' },
  ],
  deliveries: [
    { key: 'deliveryDate', label: 'Delivery Date', format: 'date' },
    { key: 'deliveryStatus', label: 'Status' },
  ],
};

function renderCell(value, col) {
  if (value === null || value === undefined || value === '') return '—';
  if (col.format === 'date') return toDMY(value) || formatDisplayDate(value) || '—';
  if (col.format === 'currency') return formatCurrency(value);
  return value;
}

function KPICard({ label, value, icon: Icon, color, subtext, onClick, selected }) {
  return (
    <div
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && onClick) onClick();
      }}
      role="button"
      tabIndex={0}
      className={cn(
        'card group relative overflow-hidden p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md cursor-pointer',
        selected
          ? 'ring-2 ring-[#2F6FEB] bg-[#2F6FEB]/10 shadow-sm'
          : 'border border-slate-200'
      )}
    >
      <div className={cn('absolute inset-y-0 left-0 w-[3px]', color?.split(' ')[0]?.replace('bg-', 'bg-') || 'bg-slate-200')} />
      <div className="flex items-start gap-3 pl-1.5">
        <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-transform duration-200 group-hover:scale-105', color)}>
          <Icon size={19} />
        </div>
        <div className="min-w-0">
          <p className="text-2xl font-bold leading-tight tracking-tight text-slate-900">
            {typeof value === 'number' ? formatNumber(value) : value}
          </p>
          <p className="mt-0.5 truncate text-xs font-medium text-slate-500">{label}</p>
          {subtext && <p className="mt-1 truncate text-[10px] text-slate-400">{subtext}</p>}
        </div>
      </div>
    </div>
  );
}

function SectionCard({ title, description, children, className }) {
  return (
    <div className={cn('card p-5', className)}>
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-slate-400">{description}</p>}
      </div>
      {children}
    </div>
  );
}

function StatusList({ items }) {
  const total = Object.values(items).reduce((sum, v) => sum + v, 0) || 1;
  return (
    <div className="space-y-2.5">
      {Object.entries(items)
        .sort(([, a], [, b]) => b - a)
        .map(([label, count]) => (
          <div key={label}>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="text-slate-600">{label}</span>
              <span className="font-semibold text-slate-800">{count}</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-[#2F6FEB]/70 transition-all duration-500"
                style={{ width: `${Math.max((count / total) * 100, 3)}%` }}
              />
            </div>
          </div>
        ))}
    </div>
  );
}

export default function OTDDashboardClient() {
  // ---------- Filters ----------
  // The default date filter is the current calendar month. The dates are
  // computed up front (local time) and sent to the API so the very first load
  // is filtered, instead of relying on the backend's fallback range.
  const [filters, setFilters] = useState(() => {
    const preset = computePresetDates('This Month');
    return {
      customer: '',
      division: '',
      orderStatus: '',
      priority: '',
      dateFrom: preset.from,
      dateTo: preset.to,
      dateRange: 'This Month',
    };
  });
  const [showFilters, setShowFilters] = useState(false);
  const [dateError, setDateError] = useState(null);

  const debouncedCustomer = useDebouncedValue(filters.customer, 350);

  // ---------- Detail / pagination state ----------
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedCard, setSelectedCard] = useState(null); // { type, label } | null
  const [page, setPage] = useState(1);

  // Refs so the loader stays stable and always reads latest values.
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const pageRef = useRef(page);
  pageRef.current = page;
  const selectedCardRef = useRef(selectedCard);
  selectedCardRef.current = selectedCard;
  const customerRef = useRef(debouncedCustomer);
  customerRef.current = debouncedCustomer;
  const dateErrorRef = useRef(dateError);
  dateErrorRef.current = dateError;
  const seqRef = useRef(0);

  // ---------- Filter handlers ----------
  const handleFilterChange = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const handleCustomerChange = (value) => {
    setFilters((prev) => ({ ...prev, customer: value }));
    setPage(1);
    setDateError(null);
  };

  const clearCustomer = () => {
    setFilters((prev) => ({ ...prev, customer: '' }));
    setPage(1);
    setDateError(null);
  };

  const handleDateRangeChange = (range) => {
    const { from, to } = computePresetDates(range);
    setFilters((prev) => ({ ...prev, dateRange: range, dateFrom: from, dateTo: to }));
    setPage(1);
    setDateError(null);
  };

  const handleDateChange = (key, value) => {
    setFilters((prev) => {
      const next = { ...prev, [key]: value };
      // Manual date entry implies a custom range.
      if (next.dateRange !== 'Custom Date') next.dateRange = 'Custom Date';
      return next;
    });
    setPage(1);
    setDateError(null);
  };

  const clearFilters = () => {
    const preset = computePresetDates('This Month');
    setFilters({
      customer: '',
      division: '',
      orderStatus: '',
      priority: '',
      dateFrom: preset.from,
      dateTo: preset.to,
      dateRange: 'This Month',
    });
    setPage(1);
    setDateError(null);
    setSelectedCard(null);
  };

  // The default "This Month" range is always applied but is not shown as an
  // extra active filter; only a user-chosen range is counted in the badge.
  const defaultDatePreset = computePresetDates('This Month');
  const isDefaultDateRange =
    filters.dateRange === 'This Month' &&
    filters.dateFrom === defaultDatePreset.from &&
    filters.dateTo === defaultDatePreset.to;

  const hasActiveFilters =
    Boolean(filters.customer) ||
    Boolean(filters.division) ||
    Boolean(filters.orderStatus) ||
    Boolean(filters.priority) ||
    (!isDefaultDateRange &&
      (Boolean(filters.dateRange) || Boolean(filters.dateFrom) || Boolean(filters.dateTo)));
  const activeFilterCount = [
    filters.customer,
    filters.division,
    filters.orderStatus,
    filters.priority,
    ...(isDefaultDateRange ? [] : [filters.dateFrom, filters.dateTo]),
  ].filter(Boolean).length;

  // ---------- Data loading ----------
  const loadDashboard = useCallback(async () => {
    const seq = ++seqRef.current;
    const cardType = selectedCardRef.current?.type;
    const pageNum = pageRef.current;

    // Custom date validation: From must not be greater than To.
    if (
      filtersRef.current.dateRange === 'Custom Date' &&
      filtersRef.current.dateFrom &&
      filtersRef.current.dateTo &&
      filtersRef.current.dateFrom > filtersRef.current.dateTo
    ) {
      const msg = 'Date From must not be greater than Date To.';
      dateErrorRef.current = msg;
      setError(msg);
      setLoading(false);
      setData(null);
      return;
    }
    dateErrorRef.current = null;
    setError(null);

    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (customerRef.current) params.set('customer', customerRef.current);
      if (filtersRef.current.division) params.set('division', filtersRef.current.division);
      if (filtersRef.current.salesPerson) params.set('salesPerson', filtersRef.current.salesPerson);
      if (filtersRef.current.orderStatus) params.set('orderStatus', filtersRef.current.orderStatus);
      if (filtersRef.current.priority) params.set('priority', filtersRef.current.priority);
      if (filtersRef.current.dateFrom) params.set('dateFrom', filtersRef.current.dateFrom);
      if (filtersRef.current.dateTo) params.set('dateTo', filtersRef.current.dateTo);
      params.set('dateRange', filtersRef.current.dateRange);
      if (cardType) params.set('cardType', cardType);
      params.set('page', String(pageNum));
      params.set('limit', String(DEFAULT_LIMIT));

      const res = await fetch(`/api/otd-dashboard?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load dashboard');
      if (seq !== seqRef.current) return;
      setData(json);
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err.message);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  // Reload when filters, date range, page, or selected card changes.
  useEffect(() => {
    loadDashboard();
  }, [
    loadDashboard,
    debouncedCustomer,
    filters.dateRange,
    filters.dateFrom,
    filters.dateTo,
    filters.division,
    filters.orderStatus,
    filters.priority,
    page,
    selectedCard,
  ]);

  // ---------- Card actions ----------
  const handleCardClick = (type, label) => {
    setPage(1);
    setSelectedCard({ type, label });
    setDateError(null);
    setError(null);
  };

  const closeDetail = () => {
    setPage(1);
    setSelectedCard(null);
    setDateError(null);
    setError(null);
  };

  // Derived detail view values.
  const detailPagination = data?.pagination;
  const detailRecords = data?.records || [];
  const detailTotal = data?.total || 0;
  const isDetailView = Boolean(selectedCard);
  const recordType =
    isDetailView &&
    CARDS.find((c) => c.key === selectedCard.type)?.recordType;

  const columns = recordType ? DETAIL_COLUMNS[recordType] : [];

  const detailPage = detailPagination?.page || 1;
  const detailLimit = detailPagination?.limit || DEFAULT_LIMIT;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0A1128] text-[#7FA8FF]">
            <LayoutGrid size={18} />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">OTD Dashboard</h2>
            <p className="text-xs text-slate-500">
              Real-time overview of your order-to-delivery operations{' '}
              {isDetailView ? `— ${selectedCard.label}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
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
          <button
            type="button"
            onClick={loadDashboard}
            className="flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 transition-colors hover:bg-slate-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters panel */}
      {showFilters && (
        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-medium text-slate-700">Filter dashboard</h3>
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
          <div className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs text-slate-500">Customer</label>
              <div className="relative">
                <input
                  type="text"
                  placeholder="Search customer name..."
                  value={filters.customer}
                  onChange={(e) => handleCustomerChange(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
                />
                {filters.customer && (
                  <button
                    type="button"
                    onClick={clearCustomer}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <p className="mt-1 text-[10px] text-slate-400">
                Search by customer name (partial, case-insensitive)
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs text-slate-500">Date Range</label>
              <select
                value={filters.dateRange}
                onChange={(e) => handleDateRangeChange(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              >
                {DATE_RANGE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Date From</label>
              <input
                type="date"
                disabled={filters.dateRange !== '' && filters.dateRange !== 'Custom Date'}
                value={filters.dateFrom}
                onChange={(e) => handleDateChange('dateFrom', e.target.value)}
                className={cn(
                  'w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15',
                  (filters.dateRange !== '' && filters.dateRange !== 'Custom Date') ? 'bg-slate-50 text-slate-400' : ''
                )}
              />
              <span className="text-[10px] text-slate-400">{filters.dateFrom ? toDMY(filters.dateFrom) : '—'}</span>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Date To</label>
              <input
                type="date"
                disabled={filters.dateRange !== '' && filters.dateRange !== 'Custom Date'}
                value={filters.dateTo}
                onChange={(e) => handleDateChange('dateTo', e.target.value)}
                className={cn(
                  'w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15',
                  (filters.dateRange !== '' && filters.dateRange !== 'Custom Date') ? 'bg-slate-50 text-slate-400' : ''
                )}
              />
              <span className="text-[10px] text-slate-400">{filters.dateTo ? toDMY(filters.dateTo) : '—'}</span>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Division</label>
              <select
                value={filters.division}
                onChange={(e) => handleFilterChange('division', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              >
                <option value="">All Divisions</option>
                {data?.filterOptions?.divisions?.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Order Status</label>
              <select
                value={filters.orderStatus}
                onChange={(e) => handleFilterChange('orderStatus', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              >
                <option value="">All Statuses</option>
                {STATUS_TABS.filter((s) => s !== 'All').map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Priority</label>
              <select
                value={filters.priority}
                onChange={(e) => handleFilterChange('priority', e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition-colors focus:border-[#2F6FEB] focus:ring-2 focus:ring-[#2F6FEB]/15"
              >
                <option value="">All Priorities</option>
                {data?.filterOptions?.priorities?.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {dateError && (
            <p className="mt-3 text-[10px] text-rose-600">{dateError}</p>
          )}
        </div>
      )}

      {/* Active range chip (only shown when a user-selected date filter exists) */}
      {filters.dateRange !== '' && (
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="font-semibold text-slate-700">Range:</span>
          <span className="font-medium text-slate-900">
            {filters.dateRange === 'Custom Date'
              ? `${filters.dateFrom ? toDMY(filters.dateFrom) : '—'} → ${filters.dateTo ? toDMY(filters.dateTo) : '—'}`
              : filters.dateRange}
          </span>
          {filters.dateRange !== 'Custom Date' && filters.dateFrom && filters.dateTo && (
            <span className="text-[10px] text-slate-400">
              ({toDMY(filters.dateFrom)} → {toDMY(filters.dateTo)})
            </span>
          )}
        </div>
      )}

      {/* Content */}
      {error && !isDetailView ? (
        <ErrorState message={error} onRetry={loadDashboard} />
      ) : loading ? (
        <div>
          <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={i} className="card animate-pulse p-4">
                <div className="mb-2 h-8 w-20 rounded bg-slate-200"></div>
                <div className="h-3 w-32 rounded bg-slate-200"></div>
              </div>
            ))}
          </div>
          {isDetailView ? <TableSkeleton rows={4} cols={6} /> : <TableSkeleton rows={5} cols={6} />}
        </div>
      ) : data ? (
        isDetailView ? (
          <DetailView />
        ) : (
          <OverviewView data={data} />
        )
      ) : (
        <EmptyState title="No data" description="Unable to load dashboard data." />
      )}
    </div>
  );

  // ------------------------------------------------------------------
  // Sub-views (defined after return for readability; hoisted via const)
  // ------------------------------------------------------------------
  function OverviewView({ data }) {
    const kpis = data.kpis;
    const ws = data.workflowSummary;

    return (
      <>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {CARDS.map((card) => {
            const selected = selectedCard?.type === card.key;
            let value;
            let subtext;
            switch (card.key) {
              case 'totalOrders':
                value = kpis.totalOrders;
                subtext = 'By Order Date';
                break;
              case 'pendingOrders':
                value = kpis.pendingOrders;
                break;
              case 'ordersReadyForBilling':
                value = kpis.ordersReadyForBilling;
                break;
              case 'materialRequired':
                value = kpis.materialRequired;
                break;
              case 'pendingMRs':
                value = kpis.pendingMRs;
                subtext = 'By MR Request Date';
                break;
              case 'pendingInvoices':
                value = kpis.pendingInvoices;
                subtext = 'By Invoice Date';
                break;
              case 'outstandingPayments':
                value = formatCurrency(kpis.outstandingPayments);
                subtext = `By Invoice Date · Invoiced: ${formatCurrency(ws.totalInvoiceValue)}`;
                break;
              case 'readyForDispatch':
                value = kpis.readyForDispatch;
                subtext = 'By Order Date';
                break;
              case 'dispatchedOrders':
                value = kpis.dispatchedOrders;
                break;
              case 'deliveredOrders':
                value = kpis.deliveredOrders;
                break;
              case 'pendingDeliveries':
                value = kpis.pendingDeliveries;
                break;
              case 'closedOrders':
                value = kpis.closedOrders;
                break;
              case 'totalOrderValue':
                value = formatCurrency(ws.totalOrderValue);
                subtext = `Paid: ${formatCurrency(ws.totalPaidValue)}`;
                break;
              default:
                value = kpis.totalOrders;
            }
            return (
              <KPICard
                key={card.key}
                label={card.label}
                value={value}
                icon={card.icon}
                color={card.color}
                subtext={subtext}
                onClick={() => handleCardClick(card.key, card.label)}
                selected={selected}
              />
            );
          })}
        </div>

        <p className="text-[10px] text-slate-400">
          Date basis — Orders and order-lifecycle cards: {ws.dateBasis?.orders || 'Order Date'} · MRs: {ws.dateBasis?.materialRequests || 'Request Date'} · Invoices and outstanding: {ws.dateBasis?.invoices || 'Invoice Date'} · Payments: {ws.dateBasis?.payments || 'Payment Date'}
        </p>

        <SectionCard
          title="Workflow Summary"
          description="Distribution of current orders across status and priority"
        >
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div>
              <h4 className="mb-3 text-xs font-medium text-slate-500">Orders by Status</h4>
              <StatusList items={ws.ordersByStatus} />
            </div>
            <div>
              <h4 className="mb-3 text-xs font-medium text-slate-500">Orders by Priority</h4>
              <StatusList items={ws.ordersByPriority} />
            </div>
          </div>
        </SectionCard>

        <SectionCard
          title="Workflow Pipeline"
          description="Mutually exclusive order stages — missing or inconsistent lifecycle records are reported below"
        >
          <div className="flex items-stretch gap-1 overflow-x-auto pb-2">
            {(ws.pipeline?.stages || []).map((step, idx, arr) => (
              <div key={step.label} className="flex items-center">
                <div className="min-w-[74px] rounded-lg border border-slate-100 bg-slate-50/60 px-2.5 py-2 text-center transition-colors hover:bg-slate-50">
                  <p className="text-sm font-bold text-slate-800">{step.value}</p>
                  <p className="mt-0.5 text-[10px] text-slate-500">{step.label}</p>
                  <div className="mx-auto mt-1.5 h-1 w-8 overflow-hidden rounded-full bg-slate-200">
                    <div
                      className={cn('h-full rounded-full', PIPELINE_COLORS[step.label] || 'bg-slate-400')}
                      style={{ width: `${Math.max((step.value / Math.max(ws.pipeline?.totalOrders || kpis.totalOrders, 1)) * 100, 6)}%` }}
                    />
                  </div>
                </div>
                {idx < arr.length - 1 && (
                  <ChevronRight size={14} className="mx-0.5 shrink-0 text-slate-300" />
                )}
              </div>
            ))}
          </div>
          {ws.pipeline?.excludedCount > 0 && (
            <p className="mt-2 text-[10px] text-amber-600">
              {ws.pipeline.excludedCount} order(s) excluded from the pipeline due to an unrecognised lifecycle status. See the data-quality report.
            </p>
          )}
          {ws.pipeline?.cancelled > 0 && (
            <p className="mt-1 text-[10px] text-slate-400">
              {ws.pipeline.cancelled} cancelled order(s) are excluded from the active pipeline but remain in Orders by Status.
            </p>
          )}
        </SectionCard>

        {data.dataQuality && (
          <SectionCard
            title="Data Quality"
            description="Report-only checks — source rows are never modified, deduplicated, or deleted"
          >
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                ['Malformed dates', data.dataQuality.summary.malformedDates],
                ['Lifecycle mismatches', data.dataQuality.summary.lifecycleMismatches],
                ['Lifecycle notes', data.dataQuality.summary.lifecycleNotes],
                ['Duplicate invoice groups', data.dataQuality.summary.duplicateInvoiceGroups],
                ['Duplicate item groups', data.dataQuality.summary.duplicateItemGroups],
                ['Order value mismatches', data.dataQuality.summary.orderValueMismatches],
                ['Blank priorities', data.dataQuality.summary.blankPriorities],
                ['Negative/zero invoices', data.dataQuality.summary.negativeOrZeroInvoices],
                ['Overpayments', data.dataQuality.summary.overpayments],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2">
                  <p className="text-sm font-semibold text-slate-800">{formatNumber(value)}</p>
                  <p className="text-[10px] text-slate-500">{label}</p>
                </div>
              ))}
            </div>
            {(data.dataQuality.malformedDates.length > 0 ||
              data.dataQuality.duplicateInvoices.length > 0 ||
              data.dataQuality.lifecycleMismatches.length > 0 ||
              data.dataQuality.lifecycleNotes.length > 0) && (
              <ul className="mt-3 space-y-1 text-[10px] text-slate-500">
                {data.dataQuality.malformedDates.slice(0, 5).map((issue) => (
                  <li key={`${issue.entity}-${issue.recordId}-${issue.field}`}>
                    Malformed date · {issue.entity} {issue.recordId} · {issue.field} = &quot;{issue.rawValue}&quot;
                  </li>
                ))}
                {data.dataQuality.duplicateInvoices.slice(0, 5).map((group) => (
                  <li key={`${group.orderId}-${group.totalInvoiceAmount}`}>
                    Duplicate-looking invoices · {group.orderId} · {group.invoiceIds.join(', ')}
                  </li>
                ))}
                {data.dataQuality.lifecycleMismatches.slice(0, 5).map((issue) => (
                  <li key={issue.orderId}>
                    Lifecycle mismatch · {issue.orderId} · {issue.reason}
                  </li>
                ))}
                {data.dataQuality.lifecycleNotes.slice(0, 5).map((issue) => (
                  <li key={`note-${issue.orderId}`}>
                    Lifecycle note · {issue.orderId} · {issue.note}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        )}
      </>
    );
  }

  function DetailView() {
    const title = selectedCard?.label || 'Records';

    return (
      <div className="card p-5">
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            <p className="text-xs text-slate-500">
              {detailTotal} matching record(s) · {filters.dateRange} range · Date basis: {CARD_DATE_BASIS[selectedCard?.type] || 'Order Date'}
              {filters.customer ? ` · Customer: "${filters.customer}"` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={closeDetail}
            className="flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-[#2F6FEB]"
          >
            <ArrowLeft size={14} />
            Back to overview
          </button>
        </div>

        {error ? (
          <ErrorState message={error} onRetry={loadDashboard} />
        ) : detailRecords.length === 0 ? (
          <EmptyState
            title="No records found"
            description="No matching records for the selected card, customer filter and date range."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                    {columns.map((col) => (
                      <th key={col.key} className="px-4 py-3">
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {detailRecords.map((record) => (
                    <tr key={record.orderId || record.invoiceId || record.mrId || record.deliveryId} className="hover:bg-slate-50">
                      {columns.map((col) => (
                        <td key={col.key} className="px-4 py-3 text-slate-700">
                          {renderCell(record[col.key], col)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex items-center justify-between">
              {detailPagination && (
                <Pagination
                  pagination={{ ...detailPagination, pageSize: detailPagination.limit }}
                  onPageChange={setPage}
                />
              )}
            </div>
          </>
        )}
      </div>
    );
  }
}
