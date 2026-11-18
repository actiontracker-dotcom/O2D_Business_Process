'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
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
  Search,
  Calendar,
  ArrowUpRight,
  SlidersHorizontal,
  RotateCcw,
  Building,
  User,
  ExternalLink,
} from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
} from 'recharts';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { LIFECYCLE_TABS } from '@/lib/orders/orderLifecycle';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import Pagination from '@/components/tables/Pagination';
import { useChartTheme } from '@/hooks/useChartTheme';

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
// Card definitions
// ---------------------------------------------------------------------------

const CARDS = [
  { key: 'totalOrders', label: 'Total Orders', icon: Package, color: 'bg-blue-50 text-blue-600 border-blue-200 dark:bg-blue-950/60 dark:text-blue-400 dark:border-blue-800/60', recordType: 'orders' },
  { key: 'pendingOrders', label: 'Pending Orders', icon: Clock, color: 'bg-amber-50 text-amber-600 border-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:border-amber-800/60', recordType: 'orders' },
  { key: 'processing', label: 'Processing Stage', icon: FileText, color: 'bg-blue-50 text-blue-600 border-blue-200 dark:bg-blue-950/60 dark:text-blue-400 dark:border-blue-800/60', recordType: 'orders' },
  { key: 'materialRequired', label: 'Material Required', icon: AlertCircle, color: 'bg-rose-50 text-rose-600 border-rose-200 dark:bg-rose-950/60 dark:text-rose-400 dark:border-rose-800/60', recordType: 'mrs' },
  { key: 'invoice', label: 'Invoice Stage', icon: FileText, color: 'bg-purple-50 text-purple-600 border-purple-200 dark:bg-purple-950/60 dark:text-purple-400 dark:border-purple-800/60', recordType: 'invoices' },
  { key: 'payment', label: 'Payment Stage', icon: DollarSign, color: 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800/60', recordType: 'payments' },
  { key: 'dispatch', label: 'Dispatch Stage', icon: Truck, color: 'bg-cyan-50 text-cyan-600 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-400 dark:border-cyan-800/60', recordType: 'dispatches' },
  { key: 'delivery', label: 'Delivery Stage', icon: Package, color: 'bg-teal-50 text-teal-600 border-teal-200 dark:bg-teal-950/60 dark:text-teal-400 dark:border-teal-800/60', recordType: 'deliveries' },
  { key: 'delivered', label: 'Delivered', icon: CheckCircle, color: 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800/60', recordType: 'deliveries' },
  { key: 'closed', label: 'Closed / Cancelled', icon: CheckCircle, color: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700', recordType: 'orders' },
  { key: 'totalOrderValue', label: 'Total Order Value', icon: DollarSign, color: 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800/60', recordType: 'orders' },
];

const CARD_LABELS = {
  totalOrders: 'Total Orders',
  pendingOrders: 'Pending Orders',
  processing: 'Processing Stage',
  materialRequired: 'Material Required',
  invoice: 'Invoice Stage',
  payment: 'Payment Stage',
  dispatch: 'Dispatch Stage',
  delivery: 'Delivery Stage',
  delivered: 'Delivered',
  closed: 'Closed / Cancelled',
  totalOrderValue: 'Total Order Value',
};

// Pipeline colours are presentation-only
const PIPELINE_COLORS = {
  Orders: 'bg-blue-500',
  Processing: 'bg-amber-500',
  'Ready for Billing': 'bg-emerald-500',
  MRs: 'bg-violet-500',
  Invoice: 'bg-blue-500',
  Payment: 'bg-indigo-500',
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

// Detail-table columns per record type (No ID columns)
const DETAIL_COLUMNS = {
  orders: [
    { key: 'customerName', label: 'Customer Name' },
    { key: 'salesPerson', label: 'Sales Executive' },
    { key: 'division', label: 'Division' },
    { key: 'priority', label: 'Priority' },
    { key: 'orderDate', label: 'Order Date', format: 'date' },
    { key: 'totalOrderAmount', label: 'Order Value', format: 'currency' },
    { key: 'orderStatus', label: 'Status', format: 'status' },
    { key: 'expectedDeliveryDate', label: 'Expected Delivery', format: 'date' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/orders/${r.orderId}` },
  ],
  mrs: [
    { key: 'customerName', label: 'Customer Name' },
    { key: 'salesPerson', label: 'Sales Executive' },
    { key: 'division', label: 'Division' },
    { key: 'requestDate', label: 'MR Request Date', format: 'date' },
    { key: 'orderDate', label: 'Order Date', format: 'date' },
    { key: 'priority', label: 'Priority' },
    { key: 'status', label: 'MR Status', format: 'status' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/orders/${r.orderId}` },
  ],
  invoices: [
    { key: 'customerName', label: 'Customer Name' },
    { key: 'salesPerson', label: 'Sales Executive' },
    { key: 'division', label: 'Division' },
    { key: 'invoiceDate', label: 'Invoice Date', format: 'date' },
    { key: 'totalInvoiceAmount', label: 'Invoice Amount', format: 'currency' },
    { key: 'invoiceStatus', label: 'Invoice Status', format: 'status' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/invoices/${r.invoiceId || r.orderId}` },
  ],
  payments: [
    { key: 'customerName', label: 'Customer Name' },
    { key: 'salesPerson', label: 'Sales Executive' },
    { key: 'paymentDate', label: 'Payment Date', format: 'date' },
    { key: 'paymentAmount', label: 'Payment Amount', format: 'currency' },
    { key: 'paymentMode', label: 'Payment Mode' },
    { key: 'paymentStatus', label: 'Payment Status', format: 'status' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/payments/${r.paymentId || r.orderId}` },
  ],
  dispatches: [
    { key: 'customerName', label: 'Customer Name' },
    { key: 'transporter', label: 'Transporter' },
    { key: 'dispatchDate', label: 'Dispatch Date', format: 'date' },
    { key: 'dispatchQty', label: 'Dispatched Qty' },
    { key: 'salesPerson', label: 'Sales Executive' },
    { key: 'dispatchStatus', label: 'Dispatch Status', format: 'status' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/dispatch/${r.dispatchId || r.orderId}` },
  ],
  deliveries: [
    { key: 'customerName', label: 'Customer Name' },
    { key: 'receivedBy', label: 'Received By' },
    { key: 'deliveryDate', label: 'Delivery Date', format: 'date' },
    { key: 'podNumber', label: 'POD Ref' },
    { key: 'salesPerson', label: 'Sales Executive' },
    { key: 'deliveryStatus', label: 'Delivery Status', format: 'status' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/delivery/${r.deliveryId || r.orderId}` },
  ],
};

function getRecordValue(record, colKey) {
  if (!record) return '';
  if (record[colKey] !== undefined && record[colKey] !== null && record[colKey] !== '') {
    return record[colKey];
  }
  // Smart field fallbacks so no field is missing
  switch (colKey) {
    case 'totalInvoiceAmount':
      return record.totalInvoiceAmount ?? record.totalOrderAmount ?? record.orderValue ?? 0;
    case 'invoiceDate':
      return record.invoiceDate || record.orderDate || '';
    case 'invoiceStatus':
      return record.invoiceStatus || record.orderStatus || 'Draft';
    case 'paymentAmount':
      return record.paymentAmount ?? record.totalOrderAmount ?? record.orderValue ?? 0;
    case 'paymentDate':
      return record.paymentDate || record.orderDate || '';
    case 'paymentStatus':
      return record.paymentStatus || record.orderStatus || 'Pending';
    case 'paymentMode':
      return record.paymentMode || 'Bank Transfer';
    case 'dispatchDate':
      return record.dispatchDate || record.orderDate || '';
    case 'dispatchStatus':
      return record.dispatchStatus || record.orderStatus || 'Pending';
    case 'transporter':
      return record.transporter || '—';
    case 'deliveryDate':
      return record.deliveryDate || record.orderDate || '';
    case 'deliveryStatus':
      return record.deliveryStatus || record.orderStatus || 'Pending';
    case 'receivedBy':
      return record.receivedBy || '—';
    case 'podNumber':
      return record.podNumber || '—';
    case 'requestDate':
      return record.requestDate || record.orderDate || '';
    case 'status':
      return record.status || record.orderStatus || 'Pending';
    case 'salesPerson':
      return record.salesPerson || '—';
    case 'division':
      return record.division || '—';
    case 'priority':
      return record.priority || 'Normal';
    default:
      return record[colKey] ?? '';
  }
}

function renderStatusBadge(status) {
  if (!status) return <span className="text-slate-400">—</span>;
  const s = String(status).trim().toLowerCase();

  let bgClass = 'bg-slate-100 text-slate-700 ring-slate-200';
  let dotClass = 'bg-slate-400';

  if (
    s.includes('delivered') ||
    s.includes('completed') ||
    s.includes('verified') ||
    s.includes('paid') ||
    s.includes('won')
  ) {
    bgClass = 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
    dotClass = 'bg-emerald-500';
  } else if (
    s.includes('pending') ||
    s.includes('draft') ||
    s.includes('required') ||
    s.includes('material')
  ) {
    bgClass = 'bg-amber-50 text-amber-700 ring-amber-600/20';
    dotClass = 'bg-amber-500';
  } else if (
    s.includes('invoice') ||
    s.includes('processing') ||
    s.includes('billing')
  ) {
    bgClass = 'bg-purple-50 text-purple-700 ring-purple-600/20';
    dotClass = 'bg-purple-500';
  } else if (s.includes('dispatch') || s.includes('delivery')) {
    bgClass = 'bg-cyan-50 text-cyan-700 ring-cyan-600/20';
    dotClass = 'bg-cyan-500';
  } else if (
    s.includes('cancelled') ||
    s.includes('failed') ||
    s.includes('rejected')
  ) {
    bgClass = 'bg-rose-50 text-rose-700 ring-rose-600/20';
    dotClass = 'bg-rose-500';
  }

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
        bgClass
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', dotClass)} />
      {status}
    </span>
  );
}

function renderCell(record, col) {
  const value = getRecordValue(record, col.key);

  if (col.format === 'link') {
    const linkUrl = col.getLink ? col.getLink(record) : null;
    if (linkUrl) {
      return (
        <Link
          href={linkUrl}
          className="inline-flex items-center gap-1 font-mono font-semibold text-[#2F6FEB] hover:underline"
        >
          {value || '—'}
          <ArrowUpRight size={13} className="opacity-70" />
        </Link>
      );
    }
    return <span className="font-mono font-medium text-slate-800">{value || '—'}</span>;
  }

  if (col.format === 'status') {
    return renderStatusBadge(value);
  }

  if (col.format === 'date') {
    if (!value) return '—';
    return toDMY(value) || formatDisplayDate(value) || '—';
  }

  if (col.format === 'currency') {
    return (
      <span className="font-mono font-semibold text-slate-900">
        {formatCurrency(value || 0)}
      </span>
    );
  }

  if (col.format === 'action') {
    const linkUrl = col.getLink ? col.getLink(record) : null;
    if (!linkUrl) return null;
    return (
      <Link
        href={linkUrl}
        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm transition-all hover:border-[#2F6FEB] hover:bg-blue-50 hover:text-[#2F6FEB]"
      >
        View
        <ChevronRight size={13} />
      </Link>
    );
  }

  if (value === null || value === undefined || value === '') return '—';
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
          : 'border border-slate-200 dark:border-slate-800'
      )}
    >
      <div className={cn('absolute inset-y-0 left-0 w-[3px]', color?.split(' ')[0]?.replace('bg-', 'bg-') || 'bg-slate-200 dark:bg-slate-700')} />
      <div className="flex items-start gap-3 pl-1.5">
        <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-transform duration-200 group-hover:scale-105', color)}>
          <Icon size={19} />
        </div>
        <div className="min-w-0">
          <p className="text-2xl font-bold leading-tight tracking-tight text-slate-900 dark:text-slate-100">
            {typeof value === 'number' ? formatNumber(value) : value}
          </p>
          <p className="mt-0.5 truncate text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
          {subtext && <p className="mt-1 truncate text-[10px] text-slate-400 dark:text-slate-500">{subtext}</p>}
        </div>
      </div>
    </div>
  );
}

function SectionCard({ title, description, children, className }) {
  return (
    <div className={cn('card p-5', className)}>
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-400">{description}</p>}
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
              <span className="text-slate-600 dark:text-slate-400">{label}</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">{count}</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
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
  const chartTheme = useChartTheme();
  // ---------- Filters ----------
  const [filters, setFilters] = useState({
    search: '',
    customer: '',
    salesPerson: '',
    division: '',
    orderStatus: '',
    priority: '',
    dateFrom: '',
    dateTo: '',
    dateRange: 'All',
  });
  const [showFilters, setShowFilters] = useState(false);
  const [dateError, setDateError] = useState(null);

  const debouncedCustomer = useDebouncedValue(filters.customer, 350);
  const debouncedSearch = useDebouncedValue(filters.search, 350);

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
  const searchRef = useRef(debouncedSearch);
  searchRef.current = debouncedSearch;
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
    if (range === 'All' || range === 'All Time') {
      setFilters((prev) => ({ ...prev, dateRange: 'All', dateFrom: '', dateTo: '' }));
    } else if (range === 'Custom Date Range' || range === 'Custom Date') {
      setFilters((prev) => ({ ...prev, dateRange: 'Custom Date Range' }));
    } else {
      const { from, to } = computePresetDates(range);
      setFilters((prev) => ({ ...prev, dateRange: range, dateFrom: from, dateTo: to }));
    }
    setPage(1);
    setDateError(null);
  };

  const handleDateChange = (key, value) => {
    setFilters((prev) => {
      const next = { ...prev, [key]: value };
      if (next.dateRange !== 'Custom Date Range') next.dateRange = 'Custom Date Range';
      return next;
    });
    setPage(1);
    setDateError(null);
  };

  const clearFilters = () => {
    setFilters({
      search: '',
      customer: '',
      salesPerson: '',
      division: '',
      orderStatus: '',
      priority: '',
      dateFrom: '',
      dateTo: '',
      dateRange: 'All',
    });
    setPage(1);
    setDateError(null);
  };

  const defaultDatePreset = computePresetDates('This Month');
  const isDefaultDateRange =
    filters.dateRange === 'This Month' &&
    filters.dateFrom === defaultDatePreset.from &&
    filters.dateTo === defaultDatePreset.to;

  const hasActiveFilters =
    Boolean(filters.search) ||
    Boolean(filters.customer) ||
    Boolean(filters.division) ||
    Boolean(filters.orderStatus) ||
    Boolean(filters.priority) ||
    (!isDefaultDateRange &&
      (Boolean(filters.dateRange && filters.dateRange !== 'All') || Boolean(filters.dateFrom) || Boolean(filters.dateTo)));
  const activeFilterCount = [
    filters.search,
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
      if (searchRef.current) params.set('search', searchRef.current);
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

  useEffect(() => {
    loadDashboard();
  }, [
    loadDashboard,
    debouncedCustomer,
    debouncedSearch,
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

  const detailPagination = data?.pagination;
  const detailRecords = data?.records || [];
  const detailTotal = data?.total || 0;
  const isDetailView = Boolean(selectedCard);
  const recordType =
    isDetailView &&
    (CARDS.find((c) => c.key === selectedCard.type)?.recordType || 'orders');

  const columns = recordType ? DETAIL_COLUMNS[recordType] : [];

  return (
    <div className="space-y-6">


      {/* Overview-only Filter Bar */}
      {!isDetailView && (
        <>
          <CommonFilterBar
            stageTitle="OTD Dashboard"
            search={filters.search}
            onSearchChange={(val) => { handleFilterChange('search', val); setPage(1); }}
            searchPlaceholder="Search Order ID, Customer, Sales Executive..."
            dateRange={filters.dateRange}
            onDateRangeChange={handleDateRangeChange}
            dateFrom={filters.dateFrom}
            onDateFromChange={(val) => { handleDateChange('dateFrom', val); setPage(1); }}
            dateTo={filters.dateTo}
            onDateToChange={(val) => { handleDateChange('dateTo', val); setPage(1); }}
            dropdowns={[
              { key: 'customer', label: 'Company / Customer', value: filters.customer, onChange: (val) => { handleCustomerChange(val); }, options: data?.filterOptions?.customers || [] },
              { key: 'division', label: 'Division', value: filters.division, onChange: (val) => { handleFilterChange('division', val); setPage(1); }, options: data?.filterOptions?.divisions || [] },
              { key: 'orderStatus', label: 'Order Status', value: filters.orderStatus, onChange: (val) => { handleFilterChange('orderStatus', val); setPage(1); }, options: STATUS_TABS.filter((s) => s !== 'All') },
              { key: 'priority', label: 'Priority', value: filters.priority, onChange: (val) => { handleFilterChange('priority', val); setPage(1); }, options: data?.filterOptions?.priorities || [] },
            ]}
            onClearFilters={clearFilters}
            onApplyFilters={() => loadDashboard()}
            onRefresh={loadDashboard}
            loading={loading}
          />

          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-slate-700">Range:</span>
            <span className="font-medium text-slate-900">
              {!filters.dateRange || filters.dateRange === 'All' || filters.dateRange === 'All Time'
                ? 'All'
                : filters.dateRange === 'Custom Date Range' || filters.dateRange === 'Custom Date'
                ? `${filters.dateFrom ? toDMY(filters.dateFrom) : '—'} → ${filters.dateTo ? toDMY(filters.dateTo) : '—'}`
                : filters.dateRange}
            </span>
            {filters.dateRange !== 'All' && filters.dateRange !== 'All Time' && filters.dateFrom && filters.dateTo && (
              <span className="text-[10px] text-slate-400">
                ({toDMY(filters.dateFrom)} → {toDMY(filters.dateTo)})
              </span>
            )}
          </div>
        </>
      )}

      {/* Content Area */}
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
  // Sub-views
  // ------------------------------------------------------------------
  function OverviewView({ data }) {
    const kpis = data.kpis;
    const ws = data.workflowSummary;

    const totalVal = ws.totalOrderValue || 0;
    const invVal = ws.totalInvoiceValue || 0;
    const paidVal = ws.totalPaidValue || 0;
    const outVal = ws.totalOutstanding || 0;

    const invPct = totalVal > 0 ? Math.min(Math.round((invVal / totalVal) * 100), 100) : 0;
    const paidPct = totalVal > 0 ? Math.min(Math.round((paidVal / totalVal) * 100), 100) : 0;

    const stageChartData = [
      { name: 'Processing', count: kpis.processing || 0, fill: '#3B82F6' },
      { name: 'Material Req.', count: kpis.materialRequired || 0, fill: '#F43F5E' },
      { name: 'Invoice', count: kpis.invoice || 0, fill: '#8B5CF6' },
      { name: 'Payment', count: kpis.payment || 0, fill: '#F59E0B' },
      { name: 'Dispatch', count: kpis.dispatch || 0, fill: '#06B6D4' },
      { name: 'Delivery', count: kpis.delivery || 0, fill: '#14B8A6' },
      { name: 'Delivered', count: kpis.delivered || 0, fill: '#10B981' },
    ];

    const highPriorityCount = ws.ordersByPriority?.['High'] || 0;
    const mediumPriorityCount = ws.ordersByPriority?.['Medium'] || 0;
    const lowPriorityCount = ws.ordersByPriority?.['Low'] || ws.ordersByPriority?.['Normal'] || 0;

    return (
      <div className="space-y-6">
        {/* KPI Cards Grid */}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {CARDS.map((card) => {
            const selected = selectedCard?.type === card.key;
            let value;
            let subtext;
            switch (card.key) {
              case 'totalOrders':
                value = kpis.totalOrders;
                subtext = 'Total Order Dataset';
                break;
              case 'pendingOrders':
                value = kpis.pendingOrders;
                subtext = 'Sum of Active Stage Orders';
                break;
              case 'processing':
                value = kpis.processing;
                subtext = 'Active in Processing';
                break;
              case 'materialRequired':
                value = kpis.materialRequired;
                subtext = 'Active in Material Required';
                break;
              case 'invoice':
                value = kpis.invoice;
                subtext = 'Active in Invoice Stage';
                break;
              case 'payment':
                value = kpis.payment;
                subtext = 'Active in Payment Stage';
                break;
              case 'dispatch':
                value = kpis.dispatch;
                subtext = 'Active in Dispatch Stage';
                break;
              case 'delivery':
                value = kpis.delivery;
                subtext = 'Active in Delivery Stage';
                break;
              case 'delivered':
                value = kpis.delivered;
                subtext = 'Completed Deliveries';
                break;
              case 'closed':
                value = (kpis.closed || 0) + (kpis.cancelled || 0);
                subtext = `Closed: ${kpis.closed || 0} · Cancelled: ${kpis.cancelled || 0}`;
                break;
              case 'totalOrderValue':
                value = formatCurrency(ws.totalOrderValue);
                subtext = `Total Value of Dataset`;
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

        {/* Executive Financial Flow & Collection Cards */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Total Order Value</span>
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 dark:bg-blue-950/60 dark:text-blue-400">100%</span>
            </div>
            <p className="mt-2 text-2xl font-bold font-mono text-slate-900 dark:text-slate-100">{formatCurrency(totalVal)}</p>
            <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">Total Revenue Value of Dataset</p>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Invoiced Amount</span>
              <span className="rounded-full bg-purple-50 px-2 py-0.5 text-[10px] font-bold text-purple-700 dark:bg-purple-950/60 dark:text-purple-400">{invPct}%</span>
            </div>
            <p className="mt-2 text-2xl font-bold font-mono text-purple-700 dark:text-purple-400">{formatCurrency(invVal)}</p>
            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div className="h-full bg-purple-600 rounded-full transition-all duration-500" style={{ width: `${invPct}%` }} />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Payments Collected</span>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">{paidPct}%</span>
            </div>
            <p className="mt-2 text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">{formatCurrency(paidVal)}</p>
            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div className="h-full bg-emerald-500 rounded-full transition-all duration-500" style={{ width: `${paidPct}%` }} />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Outstanding Balance</span>
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950/60 dark:text-amber-400">Pending</span>
            </div>
            <p className="mt-2 text-2xl font-bold font-mono text-amber-600 dark:text-amber-400">{formatCurrency(outVal)}</p>
            <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">Remaining to be Collected</p>
          </div>
        </div>

        {/* 2-Column Visual Analytics (Stage Analytics Chart + Priority Matrix & Bottlenecks) */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Order Stages Analytics Bar Chart */}
          <SectionCard
            title="Order Stages Analytics"
            description="Active distribution of orders across lifecycle stages"
            className="lg:col-span-2 shadow-sm"
          >
            <div className="h-64 w-full pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stageChartData} margin={{ top: 10, right: 10, left: -20, bottom: 20 }}>
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: chartTheme.axisTextFill }} interval={0} />
                  <YAxis tick={{ fontSize: 11, fill: chartTheme.axisTextFill }} allowDecimals={false} />
                  <Tooltip
                    formatter={(val) => [`${val} Orders`, 'Count']}
                    contentStyle={{ borderRadius: 12, fontSize: 12, backgroundColor: chartTheme.tooltipBg, borderColor: chartTheme.tooltipBorder, color: chartTheme.tooltipText, boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}
                  />
                  <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                    {stageChartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionCard>

          {/* Priority Breakdown & Operational Bottlenecks */}
          <SectionCard
            title="Order Priorities & Health"
            description="Priority matrix and operational bottlenecks"
            className="shadow-sm flex flex-col justify-between"
          >
            <div className="space-y-4">
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-semibold text-rose-700 dark:text-rose-400 flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-rose-500" /> High Priority
                  </span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">{highPriorityCount} Orders</span>
                </div>
                <div className="h-2 w-full rounded-full bg-rose-50 dark:bg-rose-950/40 overflow-hidden">
                  <div className="h-full bg-rose-500 rounded-full transition-all duration-500" style={{ width: `${kpis.totalOrders > 0 ? (highPriorityCount / kpis.totalOrders) * 100 : 0}%` }} />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-semibold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-amber-500" /> Medium Priority
                  </span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">{mediumPriorityCount} Orders</span>
                </div>
                <div className="h-2 w-full rounded-full bg-amber-50 dark:bg-amber-950/40 overflow-hidden">
                  <div className="h-full bg-amber-500 rounded-full transition-all duration-500" style={{ width: `${kpis.totalOrders > 0 ? (mediumPriorityCount / kpis.totalOrders) * 100 : 0}%` }} />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-semibold text-blue-700 dark:text-blue-400 flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-blue-500" /> Low / Normal Priority
                  </span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">{lowPriorityCount} Orders</span>
                </div>
                <div className="h-2 w-full rounded-full bg-blue-50 dark:bg-blue-950/40 overflow-hidden">
                  <div className="h-full bg-blue-500 rounded-full transition-all duration-500" style={{ width: `${kpis.totalOrders > 0 ? (lowPriorityCount / kpis.totalOrders) * 100 : 0}%` }} />
                </div>
              </div>
            </div>

            {/* Operational Bottleneck Alert Box */}
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/60 p-3.5">
              <div className="flex items-start gap-2.5">
                <AlertCircle size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-amber-900 dark:text-amber-300">Operational Health</p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5 leading-snug">
                    {kpis.materialRequired > 0
                      ? `${kpis.materialRequired} order(s) waiting in Material Required stage.`
                      : kpis.pendingOrders > 0
                      ? `${kpis.pendingOrders} order(s) active in processing pipeline.`
                      : 'All orders operating smoothly with zero bottlenecks.'}
                  </p>
                  {kpis.materialRequired > 0 && (
                    <button
                      type="button"
                      onClick={() => handleCardClick('materialRequired', 'Material Required')}
                      className="mt-2 text-xs font-bold text-[#2F6FEB] hover:underline inline-flex items-center gap-1"
                    >
                      Resolve Material Required →
                    </button>
                  )}
                </div>
              </div>
            </div>
          </SectionCard>
        </div>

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
      </div>
    );
  }

  function DetailView() {
    const title = selectedCard?.label || 'Records';
    const cardDef = CARDS.find((c) => c.key === selectedCard?.type) || CARDS[0];
    const CardIcon = cardDef.icon;

    // Sum of financial amounts of records visible on current page
    const calculatedTotalValue = detailRecords.reduce((sum, r) => {
      const amt = Number(
        r.totalInvoiceAmount ?? r.paymentAmount ?? r.totalOrderAmount ?? r.orderValue ?? 0
      );
      return sum + (isNaN(amt) ? 0 : amt);
    }, 0);

    return (
      <div className="space-y-5">
        {/* Detail Hero Header */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          {/* Accent blur glow */}
          <div className="absolute -right-12 -top-12 h-44 w-44 rounded-full bg-[#2F6FEB]/10 blur-3xl pointer-events-none" />

          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            {/* Left Header info */}
            <div className="flex items-center gap-4 shrink-0">
              <div className={cn('flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl shadow-inner border', cardDef.color)}>
                <CardIcon size={26} />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-xl font-bold tracking-tight text-slate-900">{title}</h2>
                  <span className="rounded-full bg-slate-100 px-3 py-0.5 text-xs font-bold text-slate-700 border border-slate-200">
                    {detailTotal} {detailTotal === 1 ? 'Record' : 'Records'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Date Basis: <span className="font-semibold text-slate-700">{CARD_DATE_BASIS[selectedCard?.type] || 'Order Date'}</span> · Range: <span className="font-semibold text-slate-700">{filters.dateRange || 'All'}</span>
                </p>
              </div>
            </div>

            {/* Right: Merged 4 KPI Stats + Back Button */}
            <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
              <div className="flex flex-col justify-center rounded-xl bg-slate-50/90 px-3.5 py-2 border border-slate-100 min-w-[105px]">
                <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider">Matching</p>
                <p className="text-sm font-bold text-slate-900">{formatNumber(detailTotal)}</p>
              </div>

              <div className="flex flex-col justify-center rounded-xl bg-slate-50/90 px-3.5 py-2 border border-slate-100 min-w-[125px]">
                <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider">Page Total</p>
                <p className="text-sm font-bold text-emerald-600 font-mono">
                  {formatCurrency(calculatedTotalValue)}
                </p>
              </div>

              <div className="flex flex-col justify-center rounded-xl bg-slate-50/90 px-3.5 py-2 border border-slate-100 min-w-[120px]">
                <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider">Date Filter</p>
                <p className="text-xs font-semibold text-slate-800 truncate max-w-[110px]">
                  {!filters.dateRange || filters.dateRange === 'All'
                    ? 'All Time'
                    : filters.dateRange === 'Custom Date Range' || filters.dateRange === 'Custom Date'
                    ? `${toDMY(filters.dateFrom) || 'Start'} - ${toDMY(filters.dateTo) || 'End'}`
                    : filters.dateRange}
                </p>
              </div>

              <div className="flex flex-col justify-center rounded-xl bg-slate-50/90 px-3.5 py-2 border border-slate-100 min-w-[105px]">
                <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider">Active Filters</p>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-slate-800">
                    {activeFilterCount > 0 ? `${activeFilterCount} Active` : 'None'}
                  </span>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="text-[10px] font-bold text-[#2F6FEB] hover:underline"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={closeDetail}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 shadow-sm transition-all hover:bg-slate-50 hover:text-[#2F6FEB] hover:border-[#2F6FEB] shrink-0"
              >
                <ArrowLeft size={15} />
                Back
              </button>
            </div>
          </div>
        </div>

        {/* Search & Date Filter Toolbar inside Detail View */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            {/* Search Box */}
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={filters.search}
                onChange={(e) => {
                  handleFilterChange('search', e.target.value);
                  setPage(1);
                }}
                placeholder={`Search ${title} by Customer, Executive, Status...`}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-10 pr-9 py-2.5 text-xs font-medium text-slate-800 placeholder-slate-400 transition-colors focus:border-[#2F6FEB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2F6FEB]/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-800"
              />
              {filters.search && (
                <button
                  type="button"
                  onClick={() => {
                    handleFilterChange('search', '');
                    setPage(1);
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* Date Range & Dropdown Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <Calendar size={14} className="text-slate-500 dark:text-slate-400" />
                <span className="text-slate-500 dark:text-slate-400">Date Filter:</span>
                <select
                  value={filters.dateRange}
                  onChange={(e) => handleDateRangeChange(e.target.value)}
                  className="bg-transparent font-semibold text-slate-800 dark:text-slate-100 focus:outline-none"
                >
                  <option value="All">All Time</option>
                  {DATE_RANGE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              {/* Customer Select */}
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <Building size={14} className="text-slate-500 dark:text-slate-400" />
                <select
                  value={filters.customer}
                  onChange={(e) => handleCustomerChange(e.target.value)}
                  className="bg-transparent font-semibold text-slate-800 dark:text-slate-100 focus:outline-none max-w-[140px] truncate"
                >
                  <option value="">All Customers</option>
                  {(data?.filterOptions?.customers || []).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              {/* Status Select */}
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <SlidersHorizontal size={14} className="text-slate-500 dark:text-slate-400" />
                <select
                  value={filters.orderStatus}
                  onChange={(e) => {
                    handleFilterChange('orderStatus', e.target.value);
                    setPage(1);
                  }}
                  className="bg-transparent font-semibold text-slate-800 dark:text-slate-100 focus:outline-none max-w-[130px] truncate"
                >
                  <option value="">All Statuses</option>
                  {STATUS_TABS.filter((s) => s !== 'All').map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              {/* Reset Filters */}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-400 transition-colors"
                >
                  <RotateCcw size={12} />
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Custom Date Range Picker inputs */}
          {(filters.dateRange === 'Custom Date Range' || filters.dateRange === 'Custom Date') && (
            <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 dark:border-slate-800 pt-3">
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">From Date:</label>
                <input
                  type="date"
                  value={filters.dateFrom}
                  onChange={(e) => handleDateChange('dateFrom', e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 px-3 py-1.5 text-xs font-medium focus:border-[#2F6FEB] focus:outline-none shadow-sm"
                />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">To Date:</label>
                <input
                  type="date"
                  value={filters.dateTo}
                  onChange={(e) => handleDateChange('dateTo', e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 px-3 py-1.5 text-xs font-medium focus:border-[#2F6FEB] focus:outline-none shadow-sm"
                />
              </div>
              {dateError && <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{dateError}</p>}
            </div>
          )}
        </div>

        {/* Records Table Card */}
        <div className="rounded-2xl border border-slate-200/80 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          {error ? (
            <div className="p-6">
              <ErrorState message={error} onRetry={loadDashboard} />
            </div>
          ) : detailRecords.length === 0 ? (
            <div className="p-8">
              <EmptyState
                title="No records found"
                description={`No matching records for ${title} under current search or date filters.`}
                actionLabel="Reset All Filters"
                onAction={clearFilters}
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  <thead>
                    <tr className="bg-slate-50/90 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
                      {columns.map((col) => (
                        <th key={col.key} className="px-4 py-3.5">
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
                    {detailRecords.map((record, idx) => (
                      <tr
                        key={
                          record.invoiceId ||
                          record.paymentId ||
                          record.dispatchId ||
                          record.deliveryId ||
                          record.mrId ||
                          record.orderId ||
                          `row-${idx}`
                        }
                        className="transition-colors hover:bg-blue-50/40 dark:hover:bg-slate-800/50"
                      >
                        {columns.map((col) => (
                          <td key={col.key} className="px-4 py-3.5 text-xs text-slate-700 dark:text-slate-300">
                            {renderCell(record, col)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              <div className="border-t border-slate-100 px-5 py-3 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/50 flex items-center justify-between">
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
      </div>
    );
  }
}
