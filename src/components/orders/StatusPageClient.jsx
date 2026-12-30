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
  'Available',
  'Material Required',
  'Accounts',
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

  // Restore filter state from sessionStorage on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('O2D_STATE_statusPage');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.search !== undefined) setSearch(parsed.search);
        if (parsed.customer !== undefined) setCustomer(parsed.customer);
        if (parsed.division !== undefined) setDivision(parsed.division);
        if (parsed.selectedStatus !== undefined) setSelectedStatus(parsed.selectedStatus);
        if (parsed.selectedPaymentStatus !== undefined) setSelectedPaymentStatus(parsed.selectedPaymentStatus);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
  }, []);

  const navigateToOrderDetail = (orderId) => {
    try {
      sessionStorage.setItem('O2D_STATE_statusPage', JSON.stringify({
        page,
        selectedStatus,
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

  const filtersRef = useRef({ search: debouncedSearch, customer, division, selectedStatus, selectedPaymentStatus, dateRange, dateFrom, dateTo });
  filtersRef.current = { search: debouncedSearch, customer, division, selectedStatus, selectedPaymentStatus, dateRange, dateFrom, dateTo };

  const seqRef = useRef(0);

  const loadMasterStatusOrders = useCallback(async (pageNum = 1, statusFilter = selectedStatus) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const { search: fSearch, customer: fCustomer, division: fDivision, dateRange: fDateRange, dateFrom: fDateFrom, dateTo: fDateTo } = filtersRef.current;
      const params = new URLSearchParams({ page: String(pageNum), limit: '30' });

      // Always pass status=all so permanent register loads all orders
      params.set('status', 'all');

      if (statusFilter && statusFilter !== 'All Status') {
        params.set('orderStatus', statusFilter);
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
  }, [selectedStatus]);

  useEffect(() => {
    loadMasterStatusOrders(page, selectedStatus);
  }, [loadMasterStatusOrders, page, selectedStatus, debouncedSearch, customer, division, dateRange, dateFrom, dateTo]);

  // Client-side Advanced Search over current page across all 7 fields + Payment Status Filter
  const filteredOrders = useMemo(() => {
    if (!rawOrders) return [];

    let list = rawOrders;

    // Filter by Payment Status Dropdown
    if (selectedPaymentStatus === 'Fully Paid') {
      list = list.filter((o) => {
        if (o.orderStatus === 'Cancelled') return false;
        const fin = o.financialSummary || {};
        return fin.status === 'PAID' || (fin.totalInvoicedAmount > 0 && (fin.outstandingAmount || 0) <= 0);
      });
    } else if(selectedPaymentStatus==='Partially Paid'){
      list=list.filter(o=>o.orderStatus!=='Cancelled' && o.financialSummary?.status==='PARTIAL');
    } else if (selectedPaymentStatus === 'Unpaid') {
      list = list.filter((o) => {
        if (o.orderStatus === 'Cancelled') return false;
        const fin = o.financialSummary || {};
        return fin.status === 'UNPAID' && (fin.outstandingAmount || 0) > 0;
      });
    }

    if (!debouncedSearch.trim()) return list;

    const term = debouncedSearch.trim().toLowerCase();
    return list.filter((order) => {
      const customerName = String(order.customerName || '').toLowerCase();
      const orderIdPo = [order.orderNumber, order.customerPoNo, order.orderId].filter(Boolean).join(' ').toLowerCase();
      const quotationNo = String(order.quotationNo || '').toLowerCase();
      const divisionStr = String(order.division || '').toLowerCase();
      const orderValue = String(order.totalOrderAmount || order.orderValue || '').toLowerCase();
      const formattedVal = formatCurrency(order.totalOrderAmount || order.orderValue).toLowerCase();
      const currentStatus = String(order.orderStatus || '').toLowerCase();

      const isCancelled = order.orderStatus === 'Cancelled';
      const fin = order.financialSummary || {};
      const isPaid = fin.status === 'PAID' || (fin.totalInvoicedAmount > 0 && (fin.outstandingAmount || 0) <= 0);
      const isPendingAmt = (fin.outstandingAmount || 0) > 0;

      const paymentStatusStr = isCancelled
        ? 'cancelled'
        : isPaid
          ? 'fully paid paid clear verified'
          : isPendingAmt
            ? `${formatCurrency(fin.outstandingAmount)} pending unpaid outstanding`.toLowerCase()
            : 'unbilled';

      const combinedSearchText = [
        customerName,
        orderIdPo,
        quotationNo,
        divisionStr,
        orderValue,
        formattedVal,
        currentStatus,
        paymentStatusStr,
      ].join(' ');

      return combinedSearchText.includes(term);
    });
  }, [rawOrders, debouncedSearch, selectedPaymentStatus]);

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
    selectedPaymentStatus !== 'All Payment Status' ||
    (dateRange && dateRange !== 'All' && dateRange !== 'All Time') ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const counts = useMemo(() => {
    if (!rawOrders) return { total: 0, approved: 0, onHold: 0, pending: 0, outstanding: 0 };
    const total = rawOrders.length;
    const approved = rawOrders.filter(o => o.orderStatus === 'Approved' || o.orderStatus === 'Available' || o.orderStatus === 'Processing' || o.orderStatus === 'Won').length;
    const onHold = rawOrders.filter(o => o.orderStatus === 'On Hold').length;
    const pending = rawOrders.filter(o => o.orderStatus?.toLowerCase().includes('pending') || o.financialSummary?.status === 'UNPAID').length;
    const outstanding = rawOrders.reduce((s, o) => s + (o.financialSummary?.outstandingAmount || 0), 0);
    return { total, approved, onHold, pending, outstanding };
  }, [rawOrders]);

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
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div onClick={() => { setSelectedStatus('All Status'); setSelectedPaymentStatus('All Payment Status'); setPage(1); }} className="cursor-pointer" title="View all orders">
          <KpiCard label="Total Orders" value={counts.total} icon={ShoppingBag} color="blue" />
        </div>
        <div onClick={() => { setSelectedStatus('Approved'); setPage(1); }} className="cursor-pointer" title="Click to filter Approved orders">
          <KpiCard label="Approved" value={counts.approved} icon={CheckCircle2} color="emerald" />
        </div>
        <div onClick={() => { setSelectedStatus('On Hold'); setPage(1); }} className="cursor-pointer" title="Click to filter On Hold orders">
          <KpiCard label="On Hold" value={counts.onHold} icon={Clock} color="amber" />
        </div>
        <div onClick={() => { setSelectedPaymentStatus('Unpaid'); setPage(1); }} className="cursor-pointer" title="Click to filter Pending / Unpaid orders">
          <KpiCard label="Pending / Unpaid" value={counts.pending} icon={AlertCircle} color="rose" />
        </div>
        <div className="cursor-default">
          <KpiCard label="Total Outstanding" value={formatCurrency(counts.outstanding)} icon={DollarSign} color="violet" />
        </div>
      </div>

      {/* Control Bar: Advanced Search + Date Filter + Status Dropdown + Payment Status Dropdown + Clear Button */}
      <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs text-xs">
        {/* Advanced Search Input */}
        <div className="relative flex-1 min-w-[260px]">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Advanced Search: Customer Name, Order ID/PO, Quotation No, Division, Value, Status, Payment..."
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

        {/* Right Controls Group: Date Range + Status Dropdown + Payment Status Dropdown + Clear Button */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Date Filter right next to Search */}
          <div className="flex items-center gap-1.5">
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

          {/* Status Dropdown */}
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">Status:</label>
            <select
              value={selectedStatus}
              onChange={(e) => {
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

          {/* Clear Filters Button right next to Dropdowns */}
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
        <ErrorState message={error} onRetry={() => loadMasterStatusOrders(page, selectedStatus)} />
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
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {pagination && (
            <div className="bg-white rounded-xl shadow-xs p-3">
              <Pagination
                currentPage={pagination.page}
                totalPages={pagination.totalPages}
                totalRecords={pagination.total}
                limit={pagination.limit}
                onPageChange={(p) => setPage(p)}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
