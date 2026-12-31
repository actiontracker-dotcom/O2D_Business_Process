'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Filter,
  X,
  Package,
  Truck,
  FileText,
  DollarSign,
  CheckCircle,
  Clock,
  AlertCircle,
  ChevronRight,
  ArrowLeft,
  Search,
  Calendar,
  SlidersHorizontal,
  RotateCcw,
  Building,
  User,
  Sliders,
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
import { formatDisplayDate, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { LIFECYCLE_TABS } from '@/lib/orders/orderLifecycle';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { computePresetDates as computeSharedPresetDates } from '@/lib/utils/datePresets';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import Pagination from '@/components/tables/Pagination';
import { useChartTheme } from '@/hooks/useChartTheme';
import DashboardAnalyticsSection from './DashboardAnalyticsSection';
import TargetVsAchievementCard from './TargetVsAchievementCard';

const STATUS_TABS = ['All', ...LIFECYCLE_TABS];
const DEFAULT_LIMIT = 20;

/** Converts an ISO date (YYYY-MM-DD) to DD-MM-YYYY for display. */
export function toDMY(iso) {
  if (!iso) return '';
  const parts = String(iso).split('-');
  if (parts.length !== 3) return iso;
  const [y, m, d] = parts;
  return `${d.padStart(2, '0')}-${m.padStart(2, '0')}-${y}`;
}

/** Computes preset dates (local time) in ISO YYYY-MM-DD using shared datePresets utility. */
function computePresetDates(range) {
  return computeSharedPresetDates(range);
}

const DATE_RANGE_OPTIONS = [
  'All Time',
  'Today',
  'Yesterday',
  'This Week',
  'Last Week',
  'This Month',
  'Last Month',
  'This Quarter',
  'This Year',
  'Last Year',
  'Custom Date',
];

// Card definitions
const CARDS = [
  { key: 'totalOrders', label: 'Total Orders', icon: Package, color: 'bg-blue-50 text-blue-600 border-blue-200 dark:bg-blue-950/60 dark:text-blue-400 dark:border-blue-800/60', recordType: 'orders' },
  { key: 'totalInvoiced', label: 'Total Invoice', icon: FileText, color: 'bg-indigo-50 text-indigo-600 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-400 dark:border-indigo-800/60', recordType: 'orders' },
  { key: 'materialAvailableNotInvoiced', label: 'Available', icon: CheckCircle, color: 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800/60', recordType: 'orders' },
  { key: 'materialRequiredNotInvoiced', label: 'Material Required', icon: AlertCircle, color: 'bg-rose-50 text-rose-600 border-rose-200 dark:bg-rose-950/60 dark:text-rose-400 dark:border-rose-800/60', recordType: 'orders' },
  { key: 'invoicedPendingDispatch', label: 'Invoiced (Pending Dispatch)', icon: Truck, color: 'bg-amber-50 text-amber-600 border-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:border-amber-800/60', recordType: 'orders' },
  { key: 'pendingOrders', label: 'Order not deliver', icon: Clock, color: 'bg-amber-50 text-amber-600 border-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:border-amber-800/60', recordType: 'orders' },
  { key: 'dispatchDelivery', label: 'Dispatch & Delivery', icon: Truck, color: 'bg-cyan-50 text-cyan-600 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-400 dark:border-cyan-800/60', recordType: 'orders' },
  { key: 'delivered', label: 'Delivered', icon: CheckCircle, color: 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800/60', recordType: 'deliveries' },
  { key: 'closed', label: 'Closed / Cancelled', icon: CheckCircle, color: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700', recordType: 'orders' },
  { key: 'totalOrderValue', label: 'Total Order Value', icon: DollarSign, color: 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800/60', recordType: 'orders' },
];

const CARD_DATE_BASIS = {
  totalOrders: 'Order Date',
  totalInvoiced: 'Order Date',
  materialAvailableNotInvoiced: 'Order Date',
  materialRequiredNotInvoiced: 'Order Date',
  invoicedPendingDispatch: 'Order Date',
  dispatchDelivery: 'Order Date',
  pendingOrders: 'Order Date',
  processing: 'Order Date',
  materialRequired: 'MR Request Date',
  invoice: 'Invoice Date',
  payment: 'Payment Date',
  dispatch: 'Dispatch Date',
  delivery: 'Delivery Date',
  delivered: 'Delivery Date',
  closed: 'Order Date',
  totalOrderValue: 'Order Date',
};

// Detail-table columns per record type
const DETAIL_COLUMNS = {
  orders: [
    { key: 'customerName', label: 'Customer Name', filterType: 'text' },
    { key: 'salesPerson', label: 'Sales Executive', filterType: 'select' },
    { key: 'division', label: 'Division', filterType: 'select' },
    { key: 'priority', label: 'Priority', filterType: 'select' },
    { key: 'orderDate', label: 'Order Date', format: 'date', filterType: 'dateRange' },
    { key: 'totalOrderAmount', label: 'Order Value', format: 'currency', filterType: 'numberRange' },
    { key: 'orderStatus', label: 'Status', format: 'status', filterType: 'select' },
    { key: 'expectedDeliveryDate', label: 'Expected Delivery', format: 'date', filterType: 'expectedDelivery' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/orders/${r.orderId}` },
  ],
  mrs: [
    { key: 'customerName', label: 'Customer Name', filterType: 'text' },
    { key: 'salesPerson', label: 'Sales Executive', filterType: 'select' },
    { key: 'division', label: 'Division', filterType: 'select' },
    { key: 'requestDate', label: 'MR Request Date', format: 'date', filterType: 'dateRange' },
    { key: 'orderDate', label: 'Order Date', format: 'date', filterType: 'dateRange' },
    { key: 'priority', label: 'Priority', filterType: 'select' },
    { key: 'status', label: 'MR Status', format: 'status', filterType: 'select' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/orders/${r.orderId}` },
  ],
  invoices: [
    { key: 'customerName', label: 'Customer Name', filterType: 'text' },
    { key: 'salesPerson', label: 'Sales Executive', filterType: 'select' },
    { key: 'division', label: 'Division', filterType: 'select' },
    { key: 'invoiceDate', label: 'Invoice Date', format: 'date', filterType: 'dateRange' },
    { key: 'totalInvoiceAmount', label: 'Invoice Amount', format: 'currency', filterType: 'numberRange' },
    { key: 'invoiceStatus', label: 'Invoice Status', format: 'status', filterType: 'select' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/invoices/${r.invoiceId || r.orderId}` },
  ],
  payments: [
    { key: 'customerName', label: 'Customer Name', filterType: 'text' },
    { key: 'salesPerson', label: 'Sales Executive', filterType: 'select' },
    { key: 'paymentDate', label: 'Payment Date', format: 'date', filterType: 'dateRange' },
    { key: 'paymentAmount', label: 'Payment Amount', format: 'currency', filterType: 'numberRange' },
    { key: 'paymentMode', label: 'Payment Mode', filterType: 'select' },
    { key: 'paymentStatus', label: 'Payment Status', format: 'status', filterType: 'select' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/payments/${r.paymentId || r.orderId}` },
  ],
  dispatches: [
    { key: 'customerName', label: 'Customer Name', filterType: 'text' },
    { key: 'transporter', label: 'Transporter', filterType: 'select' },
    { key: 'dispatchDate', label: 'Dispatch Date', format: 'date', filterType: 'dateRange' },
    { key: 'dispatchQty', label: 'Dispatched Qty', filterType: 'numberRange' },
    { key: 'salesPerson', label: 'Sales Executive', filterType: 'select' },
    { key: 'dispatchStatus', label: 'Dispatch Status', format: 'status', filterType: 'select' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/dispatch/${r.dispatchId || r.orderId}` },
  ],
  deliveries: [
    { key: 'customerName', label: 'Customer Name', filterType: 'text' },
    { key: 'receivedBy', label: 'Received By', filterType: 'text' },
    { key: 'deliveryDate', label: 'Delivery Date', format: 'date', filterType: 'dateRange' },
    { key: 'podNumber', label: 'POD Ref', filterType: 'text' },
    { key: 'salesPerson', label: 'Sales Executive', filterType: 'select' },
    { key: 'deliveryStatus', label: 'Delivery Status', format: 'status', filterType: 'select' },
    { key: 'action', label: 'Action', format: 'action', getLink: (r) => `/delivery/${r.deliveryId || r.orderId}` },
  ],
};

const INITIAL_COLUMN_FILTERS = {
  customerName: '',
  salesPerson: '',
  division: '',
  priority: '',
  status: '',
  transporter: '',
  paymentMode: '',
  receivedBy: '',
  podNumber: '',
  dateRangePreset: 'All Time',
  dateFrom: '',
  dateTo: '',
  includeBlankDate: false,
  expectedDeliveryFrom: '',
  expectedDeliveryTo: '',
  includeBlankExpectedDelivery: false,
  minAmount: '',
  maxAmount: '',
};

function getRecordValue(record, colKey) {
  if (!record) return '';
  if (record[colKey] !== undefined && record[colKey] !== null && record[colKey] !== '') {
    return record[colKey];
  }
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

/** Optimized multi-field search matcher with whitespace tokenization & date string support */
function matchesSearchTerm(record, term) {
  if (!term) return true;
  const cleanTerm = String(term).trim().toLowerCase();
  if (!cleanTerm) return true;

  const tokens = cleanTerm.split(/\s+/).filter(Boolean);

  const searchableValues = [
    record.orderId,
    record.orderNumber,
    record.customerId,
    record.customerName,
    record.salesPerson,
    record.division,
    record.priority,
    record.orderStatus,
    record.status,
    record.invoiceStatus,
    record.paymentStatus,
    record.dispatchStatus,
    record.deliveryStatus,
    record.mrId,
    record.invoiceId,
    record.invoiceNumber,
    record.paymentId,
    record.paymentMode,
    record.dispatchId,
    record.transporter,
    record.deliveryId,
    record.receivedBy,
    record.podNumber,
    record.orderDate,
    record.requestDate,
    record.invoiceDate,
    record.paymentDate,
    record.dispatchDate,
    record.deliveryDate,
    record.expectedDeliveryDate,
    toDMY(record.orderDate),
    toDMY(record.requestDate),
    toDMY(record.invoiceDate),
    toDMY(record.paymentDate),
    toDMY(record.dispatchDate),
    toDMY(record.deliveryDate),
    toDMY(record.expectedDeliveryDate),
  ]
    .filter((v) => v !== null && v !== undefined && v !== '')
    .join(' ')
    .toLowerCase();

  return tokens.every((token) => searchableValues.includes(token));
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

  if (col.format === 'status') {
    return renderStatusBadge(value);
  }

  if (col.format === 'date') {
    if (!value) return '—';
    return toDMY(value) || formatDisplayDate(value) || '—';
  }

  if (col.format === 'currency') {
    return (
      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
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
        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm transition-all hover:border-[#2F6FEB] hover:bg-blue-50 hover:text-[#2F6FEB] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-500 dark:hover:bg-blue-950/60 dark:hover:text-blue-400"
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

/** Form-isolated Search Bar component to prevent accidental form submit / page reload */
function DashboardSearchBar({ value, onChange, placeholder, title }) {
  return (
    <form
      onSubmit={(e) => e.preventDefault()}
      className="relative flex-1"
    >
      <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault();
        }}
        placeholder={placeholder || `Search ${title} by Customer, Executive, Status, ID...`}
        className="w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-10 pr-9 py-2.5 text-xs font-medium text-slate-800 placeholder-slate-400 transition-colors focus:border-[#2F6FEB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2F6FEB]/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-800"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
        >
          <X size={14} />
        </button>
      )}
    </form>
  );
}

// ------------------------------------------------------------------
// Top-Level Component 1: Overview View
// ------------------------------------------------------------------
function OverviewView({ data, handleCardClick, chartTheme, dateRangeLabel }) {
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
    {name:'Accounts',count:kpis.accounts||0,fill:'#0891B2'},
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
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {CARDS.map((card) => {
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
            case 'materialAvailableNotInvoiced':
              value = kpis.materialAvailableNotInvoiced ?? kpis.processing ?? 0;
              subtext = kpis.accountsInAvailableCount > 0
                ? `Ready Stock · ${kpis.accountsInAvailableCount} in Accounts`
                : 'Ready Stock · Not Invoiced';
              break;
            case 'materialRequiredNotInvoiced':
              value = kpis.materialRequiredNotInvoiced ?? kpis.materialRequired ?? 0;
              subtext = kpis.accountsInMRCount > 0
                ? `Shortage / MR · ${kpis.accountsInMRCount} in Accounts`
                : 'Shortage / MR · Not Invoiced';
              break;
            case 'invoicedPendingDispatch':
              value = kpis.invoicedPendingDispatch ?? 0;
              subtext = 'Approved · Not Sent to Dispatch';
              break;
            case 'dispatchDelivery':
              value = kpis.dispatchDelivery ?? ((kpis.dispatch || 0) + (kpis.delivery || 0));
              subtext = `Dispatch: ${kpis.dispatchDeliveryDispatchCount ?? kpis.dispatch ?? 0} · Delivery: ${kpis.dispatchDeliveryDeliveryCount ?? kpis.delivery ?? 0}`;
              break;
            case 'totalInvoiced':
              value = kpis.totalInvoiced ?? 0;
              subtext = kpis.awaitingBillingCount > 0
                ? `${kpis.billedOrdersCount ?? 0} billed (${formatCurrency(kpis.totalInvoicedAmount ?? 0)}) · ${kpis.awaitingBillingCount} awaiting bill`
                : `Billed: ${formatCurrency(kpis.totalInvoicedAmount ?? ws.totalInvoiceValue ?? 0)}`;
              break;
            case 'processing':
              value = kpis.processing;
              subtext = 'Active in Processing';
              break;
            case 'materialRequired':
              value = kpis.materialRequired;
              subtext = 'Active in Material Required';
              break;
            case 'accounts':
              value = kpis.accounts;
              subtext = `${kpis.pendingVerification} pending · ${kpis.held} held · ${kpis.approved} approved overall`;
              break;
            case 'invoice':
              value = kpis.invoice;
              subtext = `${kpis.awaitingInvoice} awaiting invoice`;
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
              selected={false}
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

      {/* Analytics & Bottlenecks Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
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

      {/* New OTD Analytics: Average Daily Dispatch, Pending Demand by Part, Top 10 Customers per Division */}
      {data.analytics && (
        <DashboardAnalyticsSection
          analytics={data.analytics}
          chartTheme={chartTheme}
          dateRangeLabel={dateRangeLabel}
        />
      )}

      {/* Interactive Target vs Achievement Graph (read-only, independent division & date filters) */}
      {data.analytics && (
        <TargetVsAchievementCard
          orders={data.analytics.targetAchievementOrders || []}
          chartTheme={chartTheme}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------
// Top-Level Component 2: Detail View Component with Universal Column Filters
// ------------------------------------------------------------------
function DetailView({
  selectedCard,
  closeDetail,
  filters,
  detailSearch,
  onDetailSearchChange,
  columnFilters,
  handleColumnFilterChange,
  clearColumnFilters,
  handleDatePresetChange,
  showColumnFilterPanel,
  setShowColumnFilterPanel,
  filteredRecords,
  paginatedRecords,
  clampedPage,
  totalPages,
  setPage,
  calculatedPageTotal,
  calculatedOverallTotal,
  activeColumnFilterCount,
  activeColumnFilterList,
  uniqueOptions,
  columns,
  data,
}) {
  const title = selectedCard?.label || 'Records';
  const cardDef = CARDS.find((c) => c.key === selectedCard?.type) || CARDS[0];
  const CardIcon = cardDef.icon;

  const hasColumnFilterFor = (type) => columns.some((col) => col.filterType === type || col.key === type);

  return (
    <div className="space-y-5">
      {/* Detail Hero Header */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="absolute -right-12 -top-12 h-44 w-44 rounded-full bg-[#2F6FEB]/10 blur-3xl pointer-events-none" />

        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Header info */}
          <div className="flex items-center gap-4 shrink-0">
            <div className={cn('flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl shadow-inner border', cardDef.color)}>
              <CardIcon size={26} />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">{title}</h2>
                <span className="rounded-full bg-slate-100 px-3 py-0.5 text-xs font-bold text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                  {filteredRecords.length} {filteredRecords.length === 1 ? 'Record' : 'Records'}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Date Basis: <span className="font-semibold text-slate-700 dark:text-slate-300">{CARD_DATE_BASIS[selectedCard?.type] || 'Order Date'}</span> · Range: <span className="font-semibold text-slate-700 dark:text-slate-300">{filters.dateRange || 'All'}</span>
              </p>
            </div>
          </div>

          {/* KPI Stats + Back Button */}
          <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
            <div className="flex flex-col justify-center rounded-xl bg-slate-50/90 px-3.5 py-2 border border-slate-100 min-w-[105px] dark:bg-slate-800 dark:border-slate-700">
              <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider dark:text-slate-400">Matching</p>
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{formatNumber(filteredRecords.length)}</p>
            </div>

            <div className="flex flex-col justify-center rounded-xl bg-slate-50/90 px-3.5 py-2 border border-slate-100 min-w-[125px] dark:bg-slate-800 dark:border-slate-700">
              <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider dark:text-slate-400">Page Total</p>
              <p className="text-sm font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                {formatCurrency(calculatedPageTotal)}
              </p>
            </div>

            <div className="flex flex-col justify-center rounded-xl bg-slate-50/90 px-3.5 py-2 border border-slate-100 min-w-[125px] dark:bg-slate-800 dark:border-slate-700">
              <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider dark:text-slate-400">Filtered Total</p>
              <p className="text-sm font-bold text-blue-600 dark:text-blue-400 font-mono">
                {formatCurrency(calculatedOverallTotal)}
              </p>
            </div>

            <div className="flex flex-col justify-center rounded-xl bg-slate-50/90 px-3.5 py-2 border border-slate-100 min-w-[110px] dark:bg-slate-800 dark:border-slate-700">
              <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider dark:text-slate-400">Active Filters</p>
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {activeColumnFilterCount > 0 ? `${activeColumnFilterCount} Active` : 'None'}
                </span>
                {activeColumnFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={clearColumnFilters}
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 shadow-sm transition-all hover:bg-slate-50 hover:text-[#2F6FEB] hover:border-[#2F6FEB] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-500 dark:hover:text-blue-400 shrink-0"
            >
              <ArrowLeft size={15} />
              Back
            </button>
          </div>
        </div>
      </div>

      {/* Toolbar with Search, Column Filter Toggle, and Quick Selects */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Global Detail Search Input (Form Isolated) */}
          <DashboardSearchBar
            value={detailSearch}
            onChange={onDetailSearchChange}
            title={title}
          />

          {/* Filter Toggle Button & Quick Selects */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Column Filter Toggle Button */}
            <button
              type="button"
              onClick={() => setShowColumnFilterPanel(!showColumnFilterPanel)}
              className={cn(
                'inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold shadow-sm transition-all duration-150',
                showColumnFilterPanel || activeColumnFilterCount > 0
                  ? 'bg-[#2F6FEB] text-white ring-2 ring-[#2F6FEB]/30'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-700'
              )}
            >
              <Filter size={14} />
              <span>Column Filters</span>
              {activeColumnFilterCount > 0 && (
                <span className={cn(
                  'flex h-4 min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold',
                  showColumnFilterPanel || activeColumnFilterCount > 0 ? 'bg-white text-[#2F6FEB]' : 'bg-[#2F6FEB] text-white'
                )}>
                  {activeColumnFilterCount}
                </span>
              )}
            </button>

            {/* Reset Column Filters */}
            {activeColumnFilterCount > 0 && (
              <button
                type="button"
                onClick={clearColumnFilters}
                className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-400 transition-colors"
              >
                <RotateCcw size={12} />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Active Filter Chips Bar */}
        {activeColumnFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 dark:border-slate-800 pt-3">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider dark:text-slate-400">Active Column Filters:</span>
            {activeColumnFilterList.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 border border-blue-200/80 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/80"
              >
                {chip.label}
                <button
                  type="button"
                  onClick={() => {
                    if (chip.key === 'customerName') handleColumnFilterChange('customerName', '');
                    if (chip.key === 'salesPerson') handleColumnFilterChange('salesPerson', '');
                    if (chip.key === 'division') handleColumnFilterChange('division', '');
                    if (chip.key === 'priority') handleColumnFilterChange('priority', '');
                    if (chip.key === 'status') handleColumnFilterChange('status', '');
                    if (chip.key === 'transporter') handleColumnFilterChange('transporter', '');
                    if (chip.key === 'paymentMode') handleColumnFilterChange('paymentMode', '');
                    if (chip.key === 'receivedBy') handleColumnFilterChange('receivedBy', '');
                    if (chip.key === 'podNumber') handleColumnFilterChange('podNumber', '');
                    if (chip.key === 'dateRange') {
                      handleColumnFilterChange('dateFrom', '');
                      handleColumnFilterChange('dateTo', '');
                      handleColumnFilterChange('dateRangePreset', 'All Time');
                    }
                    if (chip.key === 'expectedDelivery') {
                      handleColumnFilterChange('expectedDeliveryFrom', '');
                      handleColumnFilterChange('expectedDeliveryTo', '');
                    }
                    if (chip.key === 'amountRange') {
                      handleColumnFilterChange('minAmount', '');
                      handleColumnFilterChange('maxAmount', '');
                    }
                  }}
                  className="hover:text-blue-900 dark:hover:text-white"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={clearColumnFilters}
              className="text-xs font-bold text-[#2F6FEB] hover:underline ml-1"
            >
              Reset All
            </button>
          </div>
        )}

        {/* Expandable Column Filter Panel */}
        {showColumnFilterPanel && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4 animate-in fade-in slide-in-from-top-2 duration-150 dark:border-slate-700 dark:bg-slate-800/60">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-2">
              <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                <Sliders size={14} className="text-[#2F6FEB]" />
                Column Filters for {title}
              </h4>
              <button
                type="button"
                onClick={() => setShowColumnFilterPanel(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X size={14} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {/* Customer Name Text Search */}
              {columns.some((c) => c.key === 'customerName') && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Customer Name</label>
                  <input
                    type="text"
                    value={columnFilters.customerName}
                    onChange={(e) => handleColumnFilterChange('customerName', e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder="Filter customer..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                  />
                </div>
              )}

              {/* Sales Executive Select */}
              {columns.some((c) => c.key === 'salesPerson') && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Sales Executive</label>
                  <select
                    value={columnFilters.salesPerson}
                    onChange={(e) => handleColumnFilterChange('salesPerson', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                  >
                    <option value="">All Sales Executives</option>
                    {(uniqueOptions.salesPerson || []).map((sp) => (
                      <option key={sp} value={sp}>
                        {sp}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Division Select */}
              {columns.some((c) => c.key === 'division') && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Division</label>
                  <select
                    value={columnFilters.division}
                    onChange={(e) => handleColumnFilterChange('division', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                  >
                    <option value="">All Divisions</option>
                    {(uniqueOptions.division || []).map((div) => (
                      <option key={div} value={div}>
                        {div}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Priority Select */}
              {columns.some((c) => c.key === 'priority') && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Priority</label>
                  <select
                    value={columnFilters.priority}
                    onChange={(e) => handleColumnFilterChange('priority', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                  >
                    <option value="">All Priorities</option>
                    {(uniqueOptions.priority || []).map((prio) => (
                      <option key={prio} value={prio}>
                        {prio}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Status Select */}
              {columns.some((c) => ['orderStatus', 'status', 'invoiceStatus', 'paymentStatus', 'dispatchStatus', 'deliveryStatus'].includes(c.key)) && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Status</label>
                  <select
                    value={columnFilters.status}
                    onChange={(e) => handleColumnFilterChange('status', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                  >
                    <option value="">All Statuses</option>
                    {(uniqueOptions.status || []).map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Transporter Filter */}
              {columns.some((c) => c.key === 'transporter') && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Transporter</label>
                  <select
                    value={columnFilters.transporter}
                    onChange={(e) => handleColumnFilterChange('transporter', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                  >
                    <option value="">All Transporters</option>
                    {(uniqueOptions.transporter || []).map((tr) => (
                      <option key={tr} value={tr}>
                        {tr}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Payment Mode Filter */}
              {columns.some((c) => c.key === 'paymentMode') && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Payment Mode</label>
                  <select
                    value={columnFilters.paymentMode}
                    onChange={(e) => handleColumnFilterChange('paymentMode', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                  >
                    <option value="">All Modes</option>
                    {(uniqueOptions.paymentMode || []).map((pm) => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Received By Filter */}
              {columns.some((c) => c.key === 'receivedBy') && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Received By</label>
                  <input
                    type="text"
                    value={columnFilters.receivedBy}
                    onChange={(e) => handleColumnFilterChange('receivedBy', e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder="Filter received by..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                  />
                </div>
              )}

              {/* POD Ref Filter */}
              {columns.some((c) => c.key === 'podNumber') && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">POD Reference</label>
                  <input
                    type="text"
                    value={columnFilters.podNumber}
                    onChange={(e) => handleColumnFilterChange('podNumber', e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder="Filter POD ref..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                  />
                </div>
              )}

              {/* Primary Date Range Column Filter */}
              {columns.some((c) => ['orderDate', 'requestDate', 'invoiceDate', 'paymentDate', 'dispatchDate', 'deliveryDate'].includes(c.key)) && (
                <div className="col-span-1 sm:col-span-2 space-y-2">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    {CARD_DATE_BASIS[selectedCard?.type] || 'Date'} Range
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={columnFilters.dateRangePreset}
                      onChange={(e) => handleDatePresetChange(e.target.value)}
                      className="col-span-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                    >
                      {DATE_RANGE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                    <div>
                      <input
                        type="date"
                        value={columnFilters.dateFrom}
                        onChange={(e) => handleColumnFilterChange('dateFrom', e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <input
                        type="date"
                        value={columnFilters.dateTo}
                        onChange={(e) => handleColumnFilterChange('dateTo', e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Expected Delivery Date Range Filter */}
              {columns.some((c) => c.key === 'expectedDeliveryDate') && (
                <div className="col-span-1 sm:col-span-2 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">Expected Delivery Range</label>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={columnFilters.includeBlankExpectedDelivery}
                        onChange={(e) => handleColumnFilterChange('includeBlankExpectedDelivery', e.target.checked)}
                        className="rounded text-[#2F6FEB] focus:ring-0"
                      />
                      Include Blank
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <input
                        type="date"
                        value={columnFilters.expectedDeliveryFrom}
                        onChange={(e) => handleColumnFilterChange('expectedDeliveryFrom', e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <input
                        type="date"
                        value={columnFilters.expectedDeliveryTo}
                        onChange={(e) => handleColumnFilterChange('expectedDeliveryTo', e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Min & Max Amount Filter */}
              {columns.some((c) => ['totalOrderAmount', 'totalInvoiceAmount', 'paymentAmount', 'dispatchQty'].includes(c.key)) && (
                <div className="col-span-1 sm:col-span-2 space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Amount / Qty Range
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      placeholder="Min Amount"
                      value={columnFilters.minAmount}
                      onChange={(e) => handleColumnFilterChange('minAmount', e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.preventDefault();
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                    />
                    <input
                      type="number"
                      placeholder="Max Amount"
                      value={columnFilters.maxAmount}
                      onChange={(e) => handleColumnFilterChange('maxAmount', e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.preventDefault();
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-[#2F6FEB] focus:outline-none dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Panel Footer */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={clearColumnFilters}
                className="text-xs font-semibold text-rose-600 hover:underline dark:text-rose-400"
              >
                Clear Column Filters
              </button>
              <button
                type="button"
                onClick={() => setShowColumnFilterPanel(false)}
                className="rounded-lg bg-[#2F6FEB] px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-600 shadow-sm"
              >
                Apply & Close
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Records Table Card */}
      <div className="rounded-2xl border border-slate-200/80 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        {filteredRecords.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="No records found"
              description={`No matching records for ${title} under active column filters.`}
              actionLabel="Reset All Column Filters"
              onAction={clearColumnFilters}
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
                  {paginatedRecords.map((record, idx) => (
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

            {/* Client-side Pagination */}
            <div className="border-t border-slate-100 px-5 py-3 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/50 flex items-center justify-between">
              <Pagination
                pagination={{
                  page: clampedPage,
                  limit: DEFAULT_LIMIT,
                  pageSize: DEFAULT_LIMIT,
                  total: filteredRecords.length,
                  totalPages,
                  hasNextPage: clampedPage < totalPages,
                  hasPreviousPage: clampedPage > 1,
                }}
                onPageChange={setPage}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------
// Main OTDDashboardClient Export
// ------------------------------------------------------------------
export default function OTDDashboardClient() {
  const chartTheme = useChartTheme();

  // Overview top-level filters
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

  // Universal Column Filters state (for Detail View)
  const [columnFilters, setColumnFilters] = useState(INITIAL_COLUMN_FILTERS);
  const [detailSearch, setDetailSearch] = useState('');
  const [showColumnFilterPanel, setShowColumnFilterPanel] = useState(false);

  // Debounced search & text filter values (350ms delay)
  const debouncedSearch = useDebouncedValue(filters.search, 350);
  const debouncedDetailSearch = useDebouncedValue(detailSearch, 250);
  const debouncedCustomerName = useDebouncedValue(columnFilters.customerName, 350);
  const debouncedReceivedBy = useDebouncedValue(columnFilters.receivedBy, 350);
  const debouncedPodNumber = useDebouncedValue(columnFilters.podNumber, 350);

  // Detail view state
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedCard, setSelectedCard] = useState(null);
  const [page, setPage] = useState(1);

  const seqRef = useRef(0);

  // Update top-level filter
  const handleFilterChange = useCallback((key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  }, []);

  const handleDateRangeChange = useCallback((range) => {
    if (range === 'All' || range === 'All Time') {
      setFilters((prev) => ({ ...prev, dateRange: 'All', dateFrom: '', dateTo: '' }));
    } else if (range === 'Custom Date Range' || range === 'Custom Date') {
      setFilters((prev) => ({ ...prev, dateRange: 'Custom Date Range' }));
    } else {
      const { from, to } = computePresetDates(range);
      setFilters((prev) => ({ ...prev, dateRange: range, dateFrom: from, dateTo: to }));
    }
    setPage(1);
  }, []);

  const clearOverviewFilters = useCallback(() => {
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
  }, []);

  // Data loader for main dataset — sends ALL overview filters to server
  const loadDashboard = useCallback(async () => {
    if (
      filters.dateRange === 'Custom Date Range' &&
      filters.dateFrom &&
      filters.dateTo &&
      filters.dateFrom > filters.dateTo
    ) {
      return;
    }

    const seq = ++seqRef.current;
    setError(null);
    setLoading(true);

    try {
      const params = new URLSearchParams();
      if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());
      if (filters.customer) params.set('customer', filters.customer);
      if (filters.salesPerson) params.set('salesPerson', filters.salesPerson);
      if (filters.division) params.set('division', filters.division);
      if (filters.orderStatus) params.set('orderStatus', filters.orderStatus);
      if (filters.priority) params.set('priority', filters.priority);
      if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
      if (filters.dateTo) params.set('dateTo', filters.dateTo);
      if (filters.dateRange) params.set('dateRange', filters.dateRange);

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
  }, [
    debouncedSearch,
    filters.customer,
    filters.salesPerson,
    filters.division,
    filters.orderStatus,
    filters.priority,
    filters.dateFrom,
    filters.dateTo,
    filters.dateRange,
  ]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Card click & detail navigation
  const handleCardClick = useCallback((type, label) => {
    setSelectedCard({ type, label });
    setDetailSearch('');
    setPage(1);
  }, []);

  const closeDetail = useCallback(() => {
    setSelectedCard(null);
    setDetailSearch('');
    setPage(1);
  }, []);

  const recordType = selectedCard
    ? CARDS.find((c) => c.key === selectedCard.type)?.recordType || 'orders'
    : 'orders';
  const columns = DETAIL_COLUMNS[recordType] || [];

  // Raw dataset for the selected card
  const rawCardRecords = useMemo(() => {
    if (!data || !selectedCard) return [];
    if (data.allCardRecords && data.allCardRecords[selectedCard.type]) {
      return data.allCardRecords[selectedCard.type];
    }
    return data.records || [];
  }, [data, selectedCard]);

  // Unique filter option lists for dropdowns in detail filter panel
  const uniqueOptions = useMemo(() => {
    if (!rawCardRecords || rawCardRecords.length === 0) {
      return {
        salesPerson: data?.filterOptions?.salesPersons || [],
        division: data?.filterOptions?.divisions || [],
        priority: data?.filterOptions?.priorities || [],
        status: data?.filterOptions?.statuses || [],
        transporter: [],
        paymentMode: [],
      };
    }
    const extract = (colKey) =>
      [...new Set(rawCardRecords.map((r) => getRecordValue(r, colKey)).filter((v) => v !== '' && v !== null && v !== undefined && v !== '—'))].sort();

    return {
      salesPerson: extract('salesPerson'),
      division: extract('division'),
      priority: extract('priority'),
      status: [
        ...new Set([
          ...extract('orderStatus'),
          ...extract('status'),
          ...extract('invoiceStatus'),
          ...extract('paymentStatus'),
          ...extract('dispatchStatus'),
          ...extract('deliveryStatus'),
        ]),
      ].sort(),
      transporter: extract('transporter'),
      paymentMode: extract('paymentMode'),
    };
  }, [rawCardRecords, data?.filterOptions]);

  // Handler for column filter edits (resets pagination to page 1)
  const handleColumnFilterChange = useCallback((key, value) => {
    setColumnFilters((prev) => {
      const next = { ...prev, [key]: value };
      if ((key === 'dateFrom' || key === 'dateTo') && prev.dateRangePreset !== 'Custom Date') {
        next.dateRangePreset = 'Custom Date';
      }
      return next;
    });
    setPage(1);
  }, []);

  const handleDatePresetChange = useCallback((preset) => {
    if (preset === 'All' || preset === 'All Time') {
      setColumnFilters((prev) => ({ ...prev, dateRangePreset: 'All Time', dateFrom: '', dateTo: '' }));
    } else if (preset === 'Custom Date' || preset === 'Custom Date Range') {
      setColumnFilters((prev) => ({ ...prev, dateRangePreset: 'Custom Date' }));
    } else {
      const { from, to } = computePresetDates(preset);
      setColumnFilters((prev) => ({ ...prev, dateRangePreset: preset, dateFrom: from, dateTo: to }));
    }
    setPage(1);
  }, []);

  const clearColumnFilters = useCallback(() => {
    setColumnFilters(INITIAL_COLUMN_FILTERS);
    setDetailSearch('');
    setPage(1);
  }, []);

  // Filtered dataset derived purely in memory using debounced search terms & multi-token matcher
  const filteredRecords = useMemo(() => {
    if (!rawCardRecords || rawCardRecords.length === 0) return [];
    return rawCardRecords.filter((record) => {
      // 1. Detail Search (tokenized multi-field matching with date support)
      if (debouncedDetailSearch) {
        if (!matchesSearchTerm(record, debouncedDetailSearch)) return false;
      }

      // 2. Customer Name filter (partial, case-insensitive, trim)
      if (debouncedCustomerName) {
        const term = debouncedCustomerName.trim().toLowerCase();
        const name = String(record.customerName || '').toLowerCase();
        if (!name.includes(term)) return false;
      }

      // 3. Sales Executive filter
      if (columnFilters.salesPerson) {
        if (record.salesPerson !== columnFilters.salesPerson) return false;
      }

      // 4. Division filter
      if (columnFilters.division) {
        if (record.division !== columnFilters.division) return false;
      }

      // 5. Priority filter
      if (columnFilters.priority) {
        if (record.priority !== columnFilters.priority) return false;
      }

      // 6. Status filter
      if (columnFilters.status) {
        const currentStatus = String(
          record.orderStatus ||
            record.status ||
            record.invoiceStatus ||
            record.paymentStatus ||
            record.dispatchStatus ||
            record.deliveryStatus ||
            ''
        ).trim().toLowerCase();
        if (currentStatus !== columnFilters.status.trim().toLowerCase()) return false;
      }

      // 7. Transporter
      if (columnFilters.transporter) {
        if (record.transporter !== columnFilters.transporter) return false;
      }

      // 8. Payment Mode
      if (columnFilters.paymentMode) {
        if (record.paymentMode !== columnFilters.paymentMode) return false;
      }

      // 9. Received By
      if (debouncedReceivedBy) {
        if (!String(record.receivedBy || '').toLowerCase().includes(debouncedReceivedBy.trim().toLowerCase())) return false;
      }

      // 10. POD Ref
      if (debouncedPodNumber) {
        if (!String(record.podNumber || '').toLowerCase().includes(debouncedPodNumber.trim().toLowerCase())) return false;
      }

      // 11. Main Date Column Filter
      if (columnFilters.dateFrom || columnFilters.dateTo || columnFilters.includeBlankDate) {
        const dateKey =
          recordType === 'mrs'
            ? 'requestDate'
            : recordType === 'invoices'
            ? 'invoiceDate'
            : recordType === 'payments'
            ? 'paymentDate'
            : recordType === 'dispatches'
            ? 'dispatchDate'
            : recordType === 'deliveries'
            ? 'deliveryDate'
            : 'orderDate';

        const rawVal = record[dateKey] || record.orderDate || '';
        if (!rawVal) {
          if (!columnFilters.includeBlankDate) return false;
        } else if (columnFilters.dateFrom || columnFilters.dateTo) {
          const isoDate = normalizeExcelDate(rawVal) || rawVal;
          if (columnFilters.dateFrom && isoDate < columnFilters.dateFrom) return false;
          if (columnFilters.dateTo && isoDate > columnFilters.dateTo) return false;
        }
      }

      // 12. Expected Delivery Date Filter
      if (columnFilters.expectedDeliveryFrom || columnFilters.expectedDeliveryTo || columnFilters.includeBlankExpectedDelivery) {
        const rawVal = record.expectedDeliveryDate || '';
        if (!rawVal) {
          if (!columnFilters.includeBlankExpectedDelivery) return false;
        } else if (columnFilters.expectedDeliveryFrom || columnFilters.expectedDeliveryTo) {
          const isoDate = normalizeExcelDate(rawVal) || rawVal;
          if (columnFilters.expectedDeliveryFrom && isoDate < columnFilters.expectedDeliveryFrom) return false;
          if (columnFilters.expectedDeliveryTo && isoDate > columnFilters.expectedDeliveryTo) return false;
        }
      }

      // 13. Min & Max Amount Filter
      if (columnFilters.minAmount !== '' || columnFilters.maxAmount !== '') {
        const amountKey =
          recordType === 'invoices'
            ? 'totalInvoiceAmount'
            : recordType === 'payments'
            ? 'paymentAmount'
            : recordType === 'dispatches'
            ? 'dispatchQty'
            : 'totalOrderAmount';

        const amt = Number(record[amountKey] ?? record.orderValue ?? 0);
        if (columnFilters.minAmount !== '' && !isNaN(Number(columnFilters.minAmount))) {
          if (amt < Number(columnFilters.minAmount)) return false;
        }
        if (columnFilters.maxAmount !== '' && !isNaN(Number(columnFilters.maxAmount))) {
          if (amt > Number(columnFilters.maxAmount)) return false;
        }
      }

      return true;
    });
  }, [
    rawCardRecords,
    debouncedDetailSearch,
    debouncedCustomerName,
    debouncedReceivedBy,
    debouncedPodNumber,
    columnFilters,
    recordType,
  ]);

  // Paginated subset
  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / DEFAULT_LIMIT));
  const clampedPage = Math.min(page, totalPages);
  const paginatedRecords = useMemo(() => {
    const start = (clampedPage - 1) * DEFAULT_LIMIT;
    return filteredRecords.slice(start, start + DEFAULT_LIMIT);
  }, [filteredRecords, clampedPage]);

  // Totals calculations
  const calculatedPageTotal = useMemo(() => {
    return paginatedRecords.reduce((sum, r) => {
      const amt = Number(r.totalInvoiceAmount ?? r.paymentAmount ?? r.totalOrderAmount ?? r.orderValue ?? 0);
      return sum + (isNaN(amt) ? 0 : amt);
    }, 0);
  }, [paginatedRecords]);

  const calculatedOverallTotal = useMemo(() => {
    return filteredRecords.reduce((sum, r) => {
      const amt = Number(r.totalInvoiceAmount ?? r.paymentAmount ?? r.totalOrderAmount ?? r.orderValue ?? 0);
      return sum + (isNaN(amt) ? 0 : amt);
    }, 0);
  }, [filteredRecords]);

  // Count active column filters
  const activeColumnFilterList = useMemo(() => {
    const list = [];
    if (columnFilters.customerName) list.push({ key: 'customerName', label: `Customer: "${columnFilters.customerName}"` });
    if (columnFilters.salesPerson) list.push({ key: 'salesPerson', label: `Executive: ${columnFilters.salesPerson}` });
    if (columnFilters.division) list.push({ key: 'division', label: `Division: ${columnFilters.division}` });
    if (columnFilters.priority) list.push({ key: 'priority', label: `Priority: ${columnFilters.priority}` });
    if (columnFilters.status) list.push({ key: 'status', label: `Status: ${columnFilters.status}` });
    if (columnFilters.transporter) list.push({ key: 'transporter', label: `Transporter: ${columnFilters.transporter}` });
    if (columnFilters.paymentMode) list.push({ key: 'paymentMode', label: `Payment Mode: ${columnFilters.paymentMode}` });
    if (columnFilters.receivedBy) list.push({ key: 'receivedBy', label: `Received By: "${columnFilters.receivedBy}"` });
    if (columnFilters.podNumber) list.push({ key: 'podNumber', label: `POD Ref: "${columnFilters.podNumber}"` });
    if (columnFilters.dateFrom || columnFilters.dateTo) {
      list.push({
        key: 'dateRange',
        label: `Date: ${toDMY(columnFilters.dateFrom) || 'Start'} → ${toDMY(columnFilters.dateTo) || 'End'}`,
      });
    }
    if (columnFilters.expectedDeliveryFrom || columnFilters.expectedDeliveryTo) {
      list.push({
        key: 'expectedDelivery',
        label: `Exp. Delivery: ${toDMY(columnFilters.expectedDeliveryFrom) || 'Start'} → ${toDMY(columnFilters.expectedDeliveryTo) || 'End'}`,
      });
    }
    if (columnFilters.minAmount !== '' || columnFilters.maxAmount !== '') {
      list.push({
        key: 'amountRange',
        label: `Amount: ${columnFilters.minAmount ? '₹' + formatNumber(columnFilters.minAmount) : 'Min'} - ${columnFilters.maxAmount ? '₹' + formatNumber(columnFilters.maxAmount) : 'Max'}`,
      });
    }
    return list;
  }, [columnFilters]);

  const activeColumnFilterCount = activeColumnFilterList.length;
  const isDetailView = Boolean(selectedCard);

  return (
    <div className="space-y-6">
      {/* Overview Filter Bar */}
      {!isDetailView && (
        <CommonFilterBar
          stageTitle="OTD Dashboard"
          search={filters.search}
          onSearchChange={(val) => handleFilterChange('search', val)}
          searchPlaceholder="Search Order ID, Customer, Sales Executive..."
          dateRange={filters.dateRange}
          onDateRangeChange={handleDateRangeChange}
          dateFrom={filters.dateFrom}
          onDateFromChange={(val) => handleFilterChange('dateFrom', val)}
          dateTo={filters.dateTo}
          onDateToChange={(val) => handleFilterChange('dateTo', val)}
          dropdowns={[
            { key: 'customer', label: 'Customer', value: filters.customer, onChange: (val) => handleFilterChange('customer', val), options: data?.filterOptions?.customers || [] },
            { key: 'salesPerson', label: 'Sales Executive', value: filters.salesPerson, onChange: (val) => handleFilterChange('salesPerson', val), options: data?.filterOptions?.salesPersons || [] },
            { key: 'division', label: 'Division', value: filters.division, onChange: (val) => handleFilterChange('division', val), options: data?.filterOptions?.divisions || [] },
            { key: 'orderStatus', label: 'Order Status', value: filters.orderStatus, onChange: (val) => handleFilterChange('orderStatus', val), options: [...new Set([...(data?.filterOptions?.statuses || STATUS_TABS.filter((s) => s !== 'All')), ...(filters.orderStatus ? [filters.orderStatus] : [])])] },
            { key: 'priority', label: 'Priority', value: filters.priority, onChange: (val) => handleFilterChange('priority', val), options: data?.filterOptions?.priorities || [] },
          ]}
          onClearFilters={clearOverviewFilters}
          onApplyFilters={loadDashboard}
          onRefresh={loadDashboard}
          loading={loading}
        />
      )}

      {/* Main Content Area */}
      {error && !isDetailView ? (
        <ErrorState message={error} onRetry={loadDashboard} />
      ) : loading ? (
        <div>
          <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={i} className="card animate-pulse p-4">
                <div className="mb-2 h-8 w-20 rounded bg-slate-200 dark:bg-slate-800"></div>
                <div className="h-3 w-32 rounded bg-slate-200 dark:bg-slate-800"></div>
              </div>
            ))}
          </div>
          <TableSkeleton rows={5} cols={6} />
        </div>
      ) : data ? (
        isDetailView ? (
          <DetailView
            selectedCard={selectedCard}
            closeDetail={closeDetail}
            filters={filters}
            detailSearch={detailSearch}
            onDetailSearchChange={(val) => { setDetailSearch(val); setPage(1); }}
            columnFilters={columnFilters}
            handleColumnFilterChange={handleColumnFilterChange}
            clearColumnFilters={clearColumnFilters}
            handleDatePresetChange={handleDatePresetChange}
            showColumnFilterPanel={showColumnFilterPanel}
            setShowColumnFilterPanel={setShowColumnFilterPanel}
            filteredRecords={filteredRecords}
            paginatedRecords={paginatedRecords}
            clampedPage={clampedPage}
            totalPages={totalPages}
            setPage={setPage}
            calculatedPageTotal={calculatedPageTotal}
            calculatedOverallTotal={calculatedOverallTotal}
            activeColumnFilterCount={activeColumnFilterCount}
            activeColumnFilterList={activeColumnFilterList}
            uniqueOptions={uniqueOptions}
            columns={columns}
            data={data}
          />
        ) : (
          <OverviewView
            data={data}
            handleCardClick={handleCardClick}
            chartTheme={chartTheme}
            dateRangeLabel={filters.dateRange || 'All Time'}
          />
        )
      ) : (
        <EmptyState title="No data" description="Unable to load dashboard data." />
      )}
    </div>
  );
}
