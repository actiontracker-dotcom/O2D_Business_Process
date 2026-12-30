'use client';

import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  PackageCheck, XCircle, FileText, CheckCircle2,
  Calendar, Building2, Search, X, ArrowRight,
  TrendingUp, Layers, HelpCircle, Layers3, AlertCircle, ShoppingBag, Truck, CreditCard, RotateCcw, Eye, ChevronRight, Clock, DollarSign, ExternalLink
} from 'lucide-react';
import KpiCard from '@/components/dashboard/KpiCard';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import Pagination from '@/components/tables/Pagination';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { computePresetDates, DATE_PRESET_OPTIONS } from '@/lib/utils/datePresets';
import { cn } from '@/lib/utils/cn';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { LIFECYCLE_BADGE_CLASS } from '@/lib/orders/orderLifecycle';

const STATUS_OPTIONS = [
  'All Status',
  'Approved',
  'Available',
  'Material Required',
  'Order to Company',
  'Accounts',
  'On Hold',
  'Invoice',
  'Payment',
  'Dispatch',
  'Delivery',
  'Partially Delivered',
  'Delivered',
  'Cancelled',
  'Closed',
];

const PAYMENT_STATUS_OPTIONS = [
  'All Payment Status',
  'Fully Paid',
  'Partially Paid',
  'Unpaid',
  'Pending / Unpaid',
];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function StatusPageClient() {
  const router = useRouter();
  const [rawOrders, setRawOrders] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedStatus, setSelectedStatus] = useState('All Status');
  const [selectedStatusCard, setSelectedStatusCard] = useState('');
  const [selectedTimeliness, setSelectedTimeliness] = useState('');
  const [statusCardCounts, setStatusCardCounts] = useState({ currentInvoiceOrders: 0, pendingDispatch: 0 });
  const [registerSummary, setRegisterSummary] = useState({ total: 0, approved: 0, onHold: 0, pending: 0, outstanding: 0 });
  const [timelinessCounts, setTimelinessCounts] = useState({ early: 0, onTime: 0, late: 0, onTrack: 0, missing: 0 });
  const [onTimeDeliverySummary, setOnTimeDeliverySummary] = useState({
    onTimeDeliveryPct: null,
    onTimeOrEarlyCount: 0,
    onTimeCount: 0,
    earlyCount: 0,
    lateCount: 0,
    overdueCount: 0,
    eligibleDeliveredCount: 0,
    missingExpectedDateCount: 0,
  });
  const [selectedPaymentStatus, setSelectedPaymentStatus] = useState('All Payment Status');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);

  // Filter states
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const [customer, setCustomer] = useState('');
  const [division, setDivision] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [], divisions: [] });

  // Restore filter state from sessionStorage on mount before first fetch
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('O2D_STATE_statusPage');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.search !== undefined) setSearch(parsed.search);
        if (parsed.customer !== undefined) setCustomer(parsed.customer);
        if (parsed.division !== undefined) setDivision(parsed.division);
        if (parsed.selectedStatus !== undefined) setSelectedStatus(parsed.selectedStatus);
        if (parsed.selectedStatusCard !== undefined) setSelectedStatusCard(parsed.selectedStatusCard);
        if (parsed.selectedTimeliness !== undefined) setSelectedTimeliness(parsed.selectedTimeliness);
        if (parsed.selectedPaymentStatus !== undefined) setSelectedPaymentStatus(parsed.selectedPaymentStatus);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
    setHydrated(true);
  }, []);

  const navigateToOrderDetail = (orderId) => {
    try {
      sessionStorage.setItem('O2D_STATE_statusPage', JSON.stringify({
        page,
        selectedStatus,
        selectedStatusCard,
        selectedTimeliness,
        selectedPaymentStatus,
        search,
        customer,
        division,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/orders/${orderId}`);
  };

  const filtersRef = useRef({ search: debouncedSearch, customer, division, selectedStatus, selectedStatusCard, selectedTimeliness, selectedPaymentStatus, dateRange, dateFrom, dateTo });
  filtersRef.current = { search: debouncedSearch, customer, division, selectedStatus, selectedStatusCard, selectedTimeliness, selectedPaymentStatus, dateRange, dateFrom, dateTo };

  const seqRef = useRef(0);

  const loadMasterStatusOrders = useCallback(async (pageNum = 1, statusFilter = selectedStatus, statusCard = selectedStatusCard, timeliness = selectedTimeliness) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const { search: fSearch, customer: fCustomer, division: fDivision, selectedPaymentStatus: fPay, dateRange: fDateRange, dateFrom: fDateFrom, dateTo: fDateTo } = filtersRef.current;
      const params = new URLSearchParams({ page: String(pageNum), limit: '30' });

      // Always pass status=all so permanent register loads all orders
      params.set('status', 'all');

      if (timeliness) {
        params.set('timeliness', timeliness);
      } else if (statusCard) {
        params.set('statusCard', statusCard);
      } else if (statusFilter && statusFilter !== 'All Status') {
        params.set('orderStatus', statusFilter);
      }

      if (fPay && fPay !== 'All Payment Status') {
        params.set('paymentStatus', fPay);
      }

      if (fSearch) params.set('search', fSearch);
      if (fCustomer) params.set('customer', fCustomer);
      if (fDivision) params.set('division', fDivision);
      if (fDateRange) params.set('dateRange', fDateRange);
      if (fDateFrom) params.set('dateFrom', fDateFrom);
      if (fDateTo) params.set('dateTo', fDateTo);

      const res = await fetch(`/api/orders?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load master order status register');
      if (seq !== seqRef.current) return;

      setRawOrders(json.data || []);
      setPagination(json.pagination || null);
      if (json.registerSummary) {
        setRegisterSummary(json.registerSummary);
      }
      if (json.statusCardCounts) {
        setStatusCardCounts(json.statusCardCounts);
      }
      if (json.timelinessCounts) {
        setTimelinessCounts(json.timelinessCounts);
      }
      if (json.onTimeDeliverySummary) {
        setOnTimeDeliverySummary(json.onTimeDeliverySummary);
      }
      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
          divisions: json.filterOptions.divisions || [],
        });
      }
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err.message);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [selectedStatus, selectedStatusCard, selectedTimeliness]);

  useEffect(() => {
    if (!hydrated) return;
    loadMasterStatusOrders(page, selectedStatus, selectedStatusCard, selectedTimeliness);
  }, [hydrated, loadMasterStatusOrders, page, selectedStatus, selectedStatusCard, selectedTimeliness, selectedPaymentStatus, debouncedSearch, customer, division, dateRange, dateFrom, dateTo]);

  // All filtering (search, customer, division, status, payment, date, timeliness, cards)
  // happens server-side across ALL pages so counts & pagination always match displayed rows.
  const filteredOrders = useMemo(() => rawOrders || [], [rawOrders]);

  const handleDateRangeChange = (preset) => {
    if (preset === 'All' || preset === 'All Time') {
      setDateRange('All');
      setDateFrom('');
      setDateTo('');
    } else if (preset === 'Custom Date Range' || preset === 'Custom Date') {
      setDateRange('Custom Date Range');
    } else {
      setDateRange(preset);
      const computed = computePresetDates(preset);
      setDateFrom(computed.from);
      setDateTo(computed.to);
    }
    setPage(1);
  };

  const handleClearFilters = () => {
    setSearch('');
    setCustomer('');
    setDivision('');
    setSelectedStatus('All Status');
    setSelectedStatusCard('');
    setSelectedTimeliness('');
    setSelectedPaymentStatus('All Payment Status');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const hasActiveFilters =
    Boolean(search) ||
    Boolean(customer) ||
    Boolean(division) ||
    selectedStatus !== 'All Status' ||
    Boolean(selectedStatusCard) ||
    Boolean(selectedTimeliness) ||
    selectedPaymentStatus !== 'All Payment Status' ||
    (dateRange && dateRange !== 'All' && dateRange !== 'All Time') ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const counts = registerSummary;

  return (
    <div className="space-y-4 pb-12">
      {/* Header Title */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Permanent Order Status Register</h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Real-time status tracking for every registered Won order.
          </p>
        </div>
      </div>

      {/* KPI Summary & Quick Filter Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-8 gap-3">
        <div
          onClick={() => { setSelectedStatus('All Status'); setSelectedStatusCard(''); setSelectedTimeliness(''); setSelectedPaymentStatus('All Payment Status'); setPage(1); }}
          className={cn('cursor-pointer rounded-xl transition-all', !selectedStatusCard && !selectedTimeliness && selectedStatus === 'All Status' && selectedPaymentStatus === 'All Payment Status' && 'ring-2 ring-blue-500/40')}
          title="View all orders"
        >
          <KpiCard label="Total Orders" value={counts.total} icon={ShoppingBag} color="blue" />
        </div>
        <div
          onClick={() => { setSelectedStatus('Approved'); setSelectedStatusCard(''); setSelectedTimeliness(''); setSelectedPaymentStatus('All Payment Status'); setPage(1); }}
          className={cn('cursor-pointer rounded-xl transition-all', !selectedStatusCard && !selectedTimeliness && selectedStatus === 'Approved' && 'ring-2 ring-emerald-500/60 shadow-sm')}
          title="Click to filter Approved orders"
        >
          <KpiCard label="Approved" value={counts.approved} icon={CheckCircle2} color="emerald" />
        </div>
        <div
          onClick={() => { setSelectedStatus('On Hold'); setSelectedStatusCard(''); setSelectedTimeliness(''); setSelectedPaymentStatus('All Payment Status'); setPage(1); }}
          className={cn('cursor-pointer rounded-xl transition-all', !selectedStatusCard && !selectedTimeliness && selectedStatus === 'On Hold' && 'ring-2 ring-amber-500/60 shadow-sm')}
          title="Click to filter On Hold orders"
        >
          <KpiCard label="On Hold" value={counts.onHold} icon={Clock} color="amber" />
        </div>
        <div
          onClick={() => { setSelectedStatus('All Status'); setSelectedStatusCard(''); setSelectedTimeliness(''); setSelectedPaymentStatus(selectedPaymentStatus === 'Pending / Unpaid' ? 'All Payment Status' : 'Pending / Unpaid'); setPage(1); }}
          className={cn('cursor-pointer rounded-xl transition-all', !selectedStatusCard && !selectedTimeliness && selectedPaymentStatus === 'Pending / Unpaid' && 'ring-2 ring-rose-500/60 shadow-sm')}
          title="Click to filter Pending / Unpaid orders"
        >
          <KpiCard label="Pending / Unpaid" value={counts.pending} icon={AlertCircle} color="rose" />
        </div>
        <div
          onClick={() => {
            setSelectedStatus('All Status');
            setSelectedTimeliness('');
            setSelectedPaymentStatus('All Payment Status');
            setSelectedStatusCard(selectedStatusCard === 'currentInvoice' ? '' : 'currentInvoice');
            setPage(1);
          }}
          className={cn('cursor-pointer rounded-xl transition-all', selectedStatusCard === 'currentInvoice' && 'ring-2 ring-blue-600 shadow-sm')}
          title="Unique orders currently in Invoice stage (excluding fully dispatched/delivered)"
        >
          <KpiCard label="Current Invoice Orders" value={statusCardCounts.currentInvoiceOrders} icon={FileText} color="blue" />
        </div>
        <div
          onClick={() => {
            setSelectedStatus('All Status');
            setSelectedTimeliness('');
            setSelectedPaymentStatus('All Payment Status');
            setSelectedStatusCard(selectedStatusCard === 'pendingDispatch' ? '' : 'pendingDispatch');
            setPage(1);
          }}
          className={cn('cursor-pointer rounded-xl transition-all', selectedStatusCard === 'pendingDispatch' && 'ring-2 ring-indigo-600 shadow-sm')}
          title="Unique payment-approved orders with an invoice batch not yet sent to Dispatch"
        >
          <KpiCard label="Pending Dispatch" value={statusCardCounts.pendingDispatch} icon={Truck} color="indigo" />
        </div>
        <div
          onClick={() => {
            setSelectedStatusCard('');
            setSelectedStatus('All Status');
            setSelectedPaymentStatus('All Payment Status');
            setSelectedTimeliness(selectedTimeliness === 'onTimeOrEarly' ? '' : 'onTimeOrEarly');
            setPage(1);
          }}
          className={cn('cursor-pointer rounded-xl transition-all', selectedTimeliness === 'onTimeOrEarly' && 'ring-2 ring-emerald-600 shadow-sm')}
          title={`On-Time + Early: ${onTimeDeliverySummary.onTimeOrEarlyCount} / ${onTimeDeliverySummary.eligibleDeliveredCount} delivered (Late: ${onTimeDeliverySummary.lateCount})`}
        >
          <KpiCard
            label="On-Time Delivery"
            value={onTimeDeliverySummary.onTimeDeliveryPct !== null ? `${onTimeDeliverySummary.onTimeDeliveryPct}%` : '—'}
            icon={CheckCircle2}
            color="emerald"
          />
        </div>
        <div className="cursor-default">
          <KpiCard label="Total Outstanding" value={formatCurrency(counts.outstanding)} icon={DollarSign} color="violet" />
        </div>
      </div>

      {/* Delivery Timeliness Summary Strip (Early / On Time / Late / Overdue) */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <span className="font-bold text-slate-600 dark:text-slate-300 mr-1 flex items-center gap-1.5">
          <Calendar size={14} className="text-slate-400" />
          Delivery Timeliness:
        </span>
        {[
          { key: 'onTime', label: 'On Time', count: timelinessCounts.onTime, active: 'bg-emerald-600 text-white border-emerald-600', idle: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800' },
          { key: 'early', label: 'Early', count: timelinessCounts.early, active: 'bg-sky-600 text-white border-sky-600', idle: 'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800' },
          { key: 'late', label: 'Late / Overdue', count: timelinessCounts.late, active: 'bg-rose-600 text-white border-rose-600', idle: 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800' },
          { key: 'onTrack', label: 'On Track / Due Today', count: timelinessCounts.onTrack, active: 'bg-blue-600 text-white border-blue-600', idle: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800' },
          { key: 'missing', label: 'No Expected Date', count: timelinessCounts.missing, active: 'bg-slate-700 text-white border-slate-700', idle: 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700' },
        ].map((pill) => {
          const isSelected = selectedTimeliness === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              onClick={() => {
                setSelectedStatusCard('');
                setSelectedStatus('All Status');
                setSelectedPaymentStatus('All Payment Status');
                setSelectedTimeliness(isSelected ? '' : pill.key);
                setPage(1);
              }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold transition-colors cursor-pointer',
                isSelected ? pill.active : pill.idle,
              )}
            >
              <span>{pill.label}</span>
              <span className={cn('rounded-full px-1.5 py-0.2 text-[10px]', isSelected ? 'bg-white/25 text-white' : 'bg-white/80 dark:bg-slate-900/60')}>
                {pill.count}
              </span>
            </button>
          );
        })}
        {selectedTimeliness && (
          <button
            type="button"
            onClick={() => { setSelectedTimeliness(''); setPage(1); }}
            className="ml-auto text-[11px] font-semibold text-blue-600 hover:underline"
          >
            Reset
          </button>
        )}
      </div>

      {selectedStatusCard && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
          <span>
            Showing filtered list for:{' '}
            <strong>{selectedStatusCard === 'currentInvoice' ? 'Current Invoice Orders' : 'Pending Dispatch'}</strong>{' '}
            ({pagination?.total ?? filteredOrders.length} order{(pagination?.total ?? filteredOrders.length) === 1 ? '' : 's'})
          </span>
          <button
            type="button"
            onClick={() => { setSelectedStatusCard(''); setPage(1); }}
            className="font-semibold underline hover:text-blue-700"
          >
            Show All
          </button>
        </div>
      )}

      {selectedTimeliness && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          <span>
            Showing Delivery Timeliness:{' '}
            <strong>
              {selectedTimeliness === 'onTimeOrEarly'
                ? 'On Time + Early'
                : selectedTimeliness === 'onTime'
                  ? 'On Time'
                  : selectedTimeliness === 'early'
                    ? 'Early'
                    : selectedTimeliness === 'late'
                      ? 'Late / Overdue'
                      : selectedTimeliness === 'onTrack'
                        ? 'On Track / Due Today'
                        : 'No Expected Date'}
            </strong>{' '}
            ({pagination?.total ?? filteredOrders.length} order{(pagination?.total ?? filteredOrders.length) === 1 ? '' : 's'})
          </span>
          <button
            type="button"
            onClick={() => { setSelectedTimeliness(''); setPage(1); }}
            className="font-semibold underline hover:text-emerald-700"
          >
            Show All
          </button>
        </div>
      )}

      {/* Control Bar: Advanced Search + Date Filter + Division + Customer + Status Dropdown + Payment Status Dropdown + Clear Button */}
      <div className="flex flex-col gap-3 bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs text-xs">
        {/* Advanced Search Input */}
        <div className="relative flex-1 min-w-[240px]">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Advanced Search: Customer, Order ID/PO, Quotation No, Division, Transporter, LR, Vehicle, Value, Status, Payment..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50/60 pl-10 pr-10 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800/60 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-800"
          />
          {search && (
            <button
              type="button"
              onClick={() => { setSearch(''); setPage(1); }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Controls Group: Date Range + Division + Customer + Status + Payment + Clear */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Date Filter */}
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">Date:</label>
            <select
              value={dateRange}
              onChange={(e) => handleDateRangeChange(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 cursor-pointer shadow-2xs"
            >
              {DATE_PRESET_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>

            {dateRange === 'Custom Date Range' && (
              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100"
                />
                <span className="text-slate-400 text-xs">to</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          {/* Division Dropdown */}
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">Division:</label>
            <select
              value={division}
              onChange={(e) => { setDivision(e.target.value); setPage(1); }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 cursor-pointer shadow-2xs"
            >
              <option value="">All Divisions</option>
              {filterOptions.divisions.map((divOpt) => (
                <option key={divOpt} value={divOpt}>{divOpt}</option>
              ))}
            </select>
          </div>

          {/* Customer Dropdown */}
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">Customer:</label>
            <select
              value={customer}
              onChange={(e) => { setCustomer(e.target.value); setPage(1); }}
              className="max-w-[200px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 cursor-pointer shadow-2xs"
            >
              <option value="">All Customers</option>
              {filterOptions.customers.map((custOpt) => (
                <option key={custOpt} value={custOpt}>{custOpt}</option>
              ))}
            </select>
          </div>

          {/* Status Dropdown */}
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">Status:</label>
            <select
              value={selectedStatus}
              onChange={(e) => {
                setSelectedStatusCard('');
                setSelectedTimeliness('');
                setSelectedStatus(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 cursor-pointer shadow-2xs"
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>

          {/* Payment Status Dropdown */}
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">Payment:</label>
            <select
              value={selectedPaymentStatus}
              onChange={(e) => {
                setSelectedPaymentStatus(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 cursor-pointer shadow-2xs"
            >
              {PAYMENT_STATUS_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>

          {/* Clear Filters Button */}
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 transition-colors dark:border-rose-900/60 dark:bg-rose-950/60 dark:text-rose-300 dark:hover:bg-rose-900/80 cursor-pointer shadow-2xs"
              title="Clear all filters and search"
            >
              <RotateCcw size={13} />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Error / Loading / Content */}
      {error ? (
        <ErrorState message={error} onRetry={() => loadMasterStatusOrders(page, selectedStatus, selectedStatusCard, selectedTimeliness)} />
      ) : loading ? (
        <TableSkeleton rows={10} cols={8} />
      ) : !filteredOrders || filteredOrders.length === 0 ? (
        <EmptyState
          title="No Orders Found"
          description="There are no registered orders matching your search or selected filter criteria."
          actionLabel="Clear Filters"
          onAction={handleClearFilters}
        />
      ) : (
        <div className="space-y-4">
          <div className="space-y-3">
            {filteredOrders.map((row) => {
              const isCancelled = row.orderStatus === 'Cancelled';
              const fin = row.financialSummary || { status: 'UNPAID', outstandingAmount: 0, label: 'Unpaid' };
              const isFullyPaid = fin.status === 'PAID' || (fin.totalInvoicedAmount > 0 && (fin.outstandingAmount || 0) <= 0);
              const pendingAmount = Number(fin.outstandingAmount) || 0;
              const ps = row.partialSummary || {};
              const isDispatchState = row.orderStatus === 'Dispatch';
              const isDeliveryState = row.orderStatus === 'Delivery' || row.orderStatus === 'Partially Delivered';
              const isDeliveredState = row.orderStatus === 'Delivered' || row.orderStatus === 'Closed';
              const accentClass = isCancelled
                ? 'border-l-4 border-l-rose-500'
                : isDeliveredState
                  ? 'border-l-4 border-l-emerald-500'
                  : isDeliveryState
                    ? 'border-l-4 border-l-teal-500'
                    : isDispatchState
                      ? 'border-l-4 border-l-indigo-500'
                      : row.orderStatus === 'Invoice'
                        ? 'border-l-4 border-l-blue-500'
                        : row.orderStatus === 'Accounts'
                          ? 'border-l-4 border-l-violet-500'
                          : row.orderStatus === 'Material Required'
                            ? 'border-l-4 border-l-amber-500'
                            : 'border-l-4 border-l-slate-300 dark:border-l-slate-700';

              const iconBoxClass = isDeliveredState
                ? 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm'
                : isDeliveryState
                  ? 'bg-gradient-to-br from-teal-500 to-cyan-600 text-white shadow-sm'
                  : isDispatchState
                    ? 'bg-gradient-to-br from-indigo-500 to-blue-600 text-white shadow-sm'
                    : isCancelled
                      ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300'
                      : 'bg-blue-50 text-blue-600 dark:bg-slate-800 dark:text-blue-400';

              const RowIcon = isDeliveredState ? PackageCheck : isDeliveryState || isDispatchState ? Truck : ShoppingBag;

              return (
                <div
                  key={row.orderId}
                  className={cn(
                    'rounded-xl border border-slate-200 bg-white p-4 shadow-xs hover:shadow-md transition-all duration-150 space-y-3 dark:border-slate-800 dark:bg-slate-900',
                    accentClass,
                  )}
                >
                  {/* Row 1 */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', iconBoxClass)}>
                        <RowIcon size={20} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 dark:text-slate-100 text-sm truncate">{row.customerName || '—'}</span>
                          <button
                            onClick={() => navigateToOrderDetail(row.orderId)}
                            className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 underline cursor-pointer"
                          >
                            {row.orderNumber || row.customerPoNo || row.orderId} <ExternalLink size={12} />
                          </button>
                        </div>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ring-inset shadow-2xs', statusBadgeClass(row.orderStatus))}>
                            {(row.orderStatus === 'Processing' || row.orderStatus === 'Won' || row.orderStatus === 'Material Available') ? 'Available' : row.orderStatus}
                          </span>
                          {isCancelled ? (
                            <span className="text-slate-400 text-xs">—</span>
                          ) : isFullyPaid ? (
                            <span className="inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300">
                              Fully Paid
                            </span>
                          ) : pendingAmount > 0 ? (
                            <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300">
                              {fin.status === 'PARTIAL' ? 'Partially Paid' : 'Unpaid'} · {formatCurrency(pendingAmount)}
                            </span>
                          ) : null}
                          {ps.totalDeliveredQty > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300">
                              <PackageCheck size={12} /> Delivered: {ps.totalDeliveredQty}/{row.totalRequiredQty || ps.totalDeliveredQty}
                            </span>
                          )}
                          {ps.totalInTransitQty > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300">
                              <Truck size={12} /> In Transit: {ps.totalInTransitQty}
                            </span>
                          )}
                          {ps.totalAwaitingDispatchQty > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 ring-1 ring-inset ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300">
                              <Clock size={12} /> Awaiting Dispatch: {ps.totalAwaitingDispatchQty}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Order Value</p>
                        <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{formatCurrency(row.totalOrderAmount || row.orderValue)}</p>
                      </div>
                      <button
                        onClick={() => navigateToOrderDetail(row.orderId)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors cursor-pointer"
                      >
                        <Eye size={14} /> View Details <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Row 2: Details grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-1 text-xs text-slate-600 dark:text-slate-300">
                    <div className="flex items-center gap-2">
                      <Calendar size={14} className="text-slate-400 shrink-0" />
                      <div>
                        <p className="text-[10px] text-slate-400 uppercase tracking-wide">Order Date</p>
                        <p className="font-medium text-slate-800 dark:text-slate-200">{formatDisplayDate(row.orderDate) || row.orderDate || '—'}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Layers size={14} className="text-slate-400 shrink-0" />
                      <div>
                        <p className="text-[10px] text-slate-400 uppercase tracking-wide">Division</p>
                        <p className="font-medium text-slate-800 dark:text-slate-200">{row.division || '—'}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 col-span-2 sm:col-span-2">
                      <FileText size={14} className="text-slate-400 shrink-0" />
                      <div>
                        <p className="text-[10px] text-slate-400 uppercase tracking-wide">Quotation No</p>
                        <p className="font-medium text-slate-800 dark:text-slate-200">{row.quotationNo || '—'}</p>
                      </div>
                    </div>
                  </div>

                  {/* Row 3: Quantity, Delivery Progress & Actual Transport / Delivery Mode */}
                  {(() => {
                    const fd = row.fulfillmentDetail || {};
                    const orderedQty = fd.totalOrderedQty ?? row.totalRequiredQty ?? 0;
                    const invoicedQty = fd.totalInvoicedQty ?? 0;
                    const dispatchedQty = fd.totalDispatchedQty ?? 0;
                    const deliveredQty = fd.totalDeliveredQty ?? 0;
                    const remainingDispatchQty = fd.remainingDispatchQty ?? Math.max(0, orderedQty - dispatchedQty);
                    const deliveryPct = fd.deliveryProgressPct ?? (orderedQty > 0 ? Math.min(100, Math.round((deliveredQty / orderedQty) * 100)) : 0);
                    const deliveryModeLabel = fd.actualDeliveryMode || '';
                    const batches = Array.isArray(fd.dispatchBatches) ? fd.dispatchBatches : [];
                    const pendingInvBatches = Array.isArray(fd.pendingDispatchInvoices) ? fd.pendingDispatchInvoices : [];
                    const tm = fd.deliveryTimeliness || null;
                    const tmBadgeClass =
                      tm?.category === 'onTime'
                        ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800'
                        : tm?.category === 'early'
                          ? 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:ring-sky-800'
                          : tm?.category === 'late'
                            ? 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800'
                            : tm?.category === 'onTrack'
                              ? 'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800'
                              : 'bg-slate-100 text-slate-500 ring-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:ring-slate-700';

                    return (
                      <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-800/40">
                        {tm && tm.category !== 'cancelled' && (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-2 dark:border-slate-700/70">
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-bold ring-1 ring-inset', tmBadgeClass)}>
                                {tm.category === 'late' ? <AlertCircle size={12} /> : tm.category === 'onTime' || tm.category === 'early' ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                                {tm.label}
                              </span>
                              {tm.expectedDate && (
                                <span className="text-slate-600 dark:text-slate-300">
                                  Expected: <strong>{formatDisplayDate(tm.expectedDate) || tm.expectedDate}</strong>
                                  {tm.expectedDateSource && tm.expectedDateSource !== 'Order' ? ` (${tm.expectedDateSource})` : ''}
                                </span>
                              )}
                              {tm.actualDate && (
                                <span className="text-slate-600 dark:text-slate-300">
                                  · Delivered: <strong>{formatDisplayDate(tm.actualDate) || tm.actualDate}</strong>
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Ordered Qty</p>
                            <p className="font-bold text-slate-900 dark:text-slate-100">{formatNumber(orderedQty)}</p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Invoiced Qty</p>
                            <p className="font-bold text-blue-700 dark:text-blue-400">{formatNumber(invoicedQty)}</p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dispatch</p>
                            <p className="font-bold text-indigo-700 dark:text-indigo-400">
                              Dispatch {formatNumber(dispatchedQty)}/{formatNumber(orderedQty)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Delivered</p>
                            <p className="font-bold text-emerald-700 dark:text-emerald-400">
                              {formatNumber(deliveredQty)}/{formatNumber(orderedQty)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Remaining Dispatch</p>
                            <p className={cn('font-bold', remainingDispatchQty > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400')}>
                              {formatNumber(remainingDispatchQty)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Transporter</p>
                            <p className="font-semibold text-slate-800 dark:text-slate-200 truncate" title={deliveryModeLabel || 'Not recorded'}>
                              {deliveryModeLabel || <span className="text-slate-400 font-normal">Not recorded</span>}
                            </p>
                            {(fd.transportPayBySummary || (fd.totalTransportAmount !== null && fd.totalTransportAmount !== undefined)) && (
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                {[
                                  fd.transportPayBySummary ? `Pay: ${fd.transportPayBySummary}` : '',
                                  fd.totalTransportAmount !== null && fd.totalTransportAmount !== undefined ? formatCurrency(fd.totalTransportAmount) : '',
                                ].filter(Boolean).join(' · ')}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Delivery Progress Bar */}
                        <div className="flex items-center gap-3">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap">
                            Delivery Progress
                          </span>
                          <div className="h-2 flex-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                            <div
                              className={cn(
                                'h-full rounded-full transition-all duration-300',
                                deliveryPct >= 100 ? 'bg-emerald-500' : deliveryPct > 0 ? 'bg-teal-500' : dispatchedQty > 0 ? 'bg-indigo-500' : 'bg-slate-300'
                              )}
                              style={{ width: `${deliveryPct}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 w-9 text-right">
                            {deliveryPct}%
                          </span>
                        </div>

                        {/* Batch-wise Transporter Details for Single & Multiple Partial Fulfillment Batches */}
                        {batches.length > 0 && (
                          <div className="space-y-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                                <Truck size={12} className="shrink-0" />
                                Transporter Details ({batches.length} {batches.length === 1 ? 'Batch' : 'Batches'})
                              </span>
                              {batches.length > 1 && fd.totalTransportAmount !== null && fd.totalTransportAmount !== undefined && (
                                <span className="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-800">
                                  Total Transport: {formatCurrency(fd.totalTransportAmount)}
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                              {batches.map((b) => {
                                const payByBadgeClass =
                                  b.transportPayBy === 'Customer'
                                    ? 'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800'
                                    : b.transportPayBy === 'Deepsikha'
                                      ? 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:ring-violet-800'
                                      : 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700';

                                return (
                                  <div
                                    key={b.dispatchId}
                                    className="rounded-lg border border-indigo-100 bg-white p-2.5 text-[11px] shadow-2xs space-y-2 dark:border-indigo-900/60 dark:bg-slate-900"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5 dark:border-slate-800">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-indigo-50 text-[10px] font-bold text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 shrink-0">
                                          #{b.batchNumber}
                                        </span>
                                        <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                                          {b.deliveryMode || 'Not recorded'}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        {b.transportPayBy && (
                                          <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ring-inset', payByBadgeClass)}>
                                            Pay by: {b.transportPayBy}
                                          </span>
                                        )}
                                        {b.deliveryStatus ? (
                                          <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800">
                                            {b.deliveryStatus}
                                          </span>
                                        ) : b.dispatchStatus ? (
                                          <span className="inline-flex rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-800">
                                            {b.dispatchStatus}
                                          </span>
                                        ) : null}
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1.5">
                                      <div>
                                        <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">Transport Amount</p>
                                        <p className="font-bold text-slate-900 dark:text-slate-100">
                                          {b.transportAmount !== null && b.transportAmount !== undefined
                                            ? formatCurrency(b.transportAmount)
                                            : <span className="font-normal text-slate-400">—</span>}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">Pay By</p>
                                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                                          {b.transportPayBy || <span className="font-normal text-slate-400">—</span>}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">LR Number</p>
                                        <p className="font-semibold text-slate-800 dark:text-slate-200 truncate" title={b.lrNumber || ''}>
                                          {b.lrNumber || <span className="font-normal text-slate-400">—</span>}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">Vehicle No</p>
                                        <p className="font-semibold text-slate-800 dark:text-slate-200 truncate" title={b.vehicleNumber || ''}>
                                          {b.vehicleNumber || <span className="font-normal text-slate-400">—</span>}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">Batch Qty</p>
                                        <p className="font-semibold text-slate-800 dark:text-slate-200">{formatNumber(b.dispatchQty)}</p>
                                      </div>
                                      <div>
                                        <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">Dispatch Date</p>
                                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                                          {b.dispatchDate ? (formatDisplayDate(b.dispatchDate) || b.dispatchDate) : <span className="font-normal text-slate-400">—</span>}
                                        </p>
                                      </div>
                                      {b.dispatchAddress && (
                                        <div className="col-span-2">
                                          <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">Dispatch Address</p>
                                          <p className="font-medium text-slate-700 dark:text-slate-300 truncate" title={b.dispatchAddress}>
                                            {b.dispatchAddress}
                                          </p>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {pendingInvBatches.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {pendingInvBatches.map((inv) => (
                              <span
                                key={inv.invoiceId}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-800"
                              >
                                <Clock size={11} className="shrink-0" />
                                Pending Dispatch: {inv.invoiceNumber} · Qty {formatNumber(inv.remainingQty)} ({inv.approvalType})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {pagination && pagination.totalPages > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-xl shadow-xs">
              <Pagination
                pagination={{
                  page: pagination.page,
                  totalPages: pagination.totalPages,
                  total: pagination.total,
                  pageSize: pagination.limit || pagination.pageSize || 30,
                }}
                onPageChange={(p) => setPage(p)}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
