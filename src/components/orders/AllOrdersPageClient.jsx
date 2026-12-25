'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  RefreshCw, PackageCheck, XCircle, FileText, CheckCircle2,
  Calendar, Building2, User, Search, Filter, X, ArrowRight,
  TrendingUp, Layers, HelpCircle, AlertCircle, ShoppingBag, Truck, CreditCard
} from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import Pagination from '@/components/tables/Pagination';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { computePresetDates } from '@/lib/utils/datePresets';
import { cn } from '@/lib/utils/cn';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { LIFECYCLE_BADGE_CLASS } from '@/lib/orders/orderLifecycle';

const STATUS_TABS = [
  'All Orders',
  'Processing',
  'Material Required',
  'Invoice',
  'Payment',
  'Dispatch',
  'Delivery',
  'Delivered',
  'Cancelled',
  'Closed',
];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function AllOrdersPageClient() {
  const router = useRouter();
  const [orders, setOrders] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All Orders');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);

  // Filter states
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [customer, setCustomer] = useState('');
  const [division, setDivision] = useState('');
  const [orderStatus, setOrderStatus] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [quickFilter, setQuickFilter] = useState('all');
  const [filterOptions, setFilterOptions] = useState({ customers: [], divisions: [] });

  // Restore filter state from sessionStorage on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('O2D_STATE_allOrders');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.search !== undefined) setSearch(parsed.search);
        if (parsed.customer !== undefined) setCustomer(parsed.customer);
        if (parsed.division !== undefined) setDivision(parsed.division);
        if (parsed.orderStatus !== undefined) setOrderStatus(parsed.orderStatus);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.quickFilter !== undefined) {
          setQuickFilter(parsed.quickFilter);
        } else if (parsed.activeTab) {
          if (parsed.activeTab === 'Material Required') setQuickFilter('materialRequired');
          else if (parsed.activeTab === 'Material Available' || parsed.activeTab === 'Available') setQuickFilter('available');
          else setQuickFilter('all');
        }
        if (parsed.activeTab !== undefined) setActiveTab(parsed.activeTab);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
  }, []);

  const navigateToOrderDetail = (orderId) => {
    try {
      sessionStorage.setItem('O2D_STATE_allOrders', JSON.stringify({
        page,
        activeTab,
        quickFilter,
        search,
        customer,
        division,
        orderStatus,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/orders/${orderId}`);
  };

  const filtersRef = useRef({ search: debouncedSearch, customer, division, orderStatus, dateRange, dateFrom, dateTo });
  filtersRef.current = { search: debouncedSearch, customer, division, orderStatus, dateRange, dateFrom, dateTo };

  const seqRef = useRef(0);

  const loadAllOrders = useCallback(async (pageNum = 1, tab = activeTab) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const { search: fSearch, customer: fCustomer, division: fDivision, orderStatus: fOrderStatus, dateRange: fDateRange, dateFrom: fDateFrom, dateTo: fDateTo } = filtersRef.current;
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });

      // If activeTab is 'All Orders', pass status=all to fetch ALL orders across ALL stages.
      if (tab === 'All Orders') {
        params.set('status', 'all');
      } else if (tab === 'Available' || tab === 'Material Available') {
        params.set('status', 'available');
      } else if (tab === 'Material Required') {
        params.set('status', 'material required');
      } else if (tab === 'Order to Company' || tab === 'order to company') {
        params.set('status', 'order to company');
      } else {
        params.set('status', tab);
      }

      if (fOrderStatus) params.set('orderStatus', fOrderStatus);
      if (fSearch) params.set('search', fSearch);
      if (fCustomer) params.set('customer', fCustomer);
      if (fDivision) params.set('division', fDivision);
      if (fDateRange) params.set('dateRange', fDateRange);
      if (fDateFrom) params.set('dateFrom', fDateFrom);
      if (fDateTo) params.set('dateTo', fDateTo);

      const res = await fetch(`/api/orders?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load all orders');
      if (seq !== seqRef.current) return;

      setOrders(json.data || []);
      setPagination(json.pagination || null);
      if (json.summary) setSummary(json.summary);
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
  }, [activeTab]);

  useEffect(() => {
    loadAllOrders(page, activeTab);
  }, [loadAllOrders, page, activeTab, debouncedSearch, customer, division, orderStatus, dateRange, dateFrom, dateTo]);

  const [checkingStockMap, setCheckingStockMap] = useState({});
  const autoCheckAttemptedRef = useRef(new Set());

  // Automatically trigger background stock evaluation for any orders with "Pending Check" status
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
        console.warn(`[AllOrdersPage] Auto background stock check failed for ${oid}:`, err);
      } finally {
        setCheckingStockMap((prev) => ({ ...prev, [oid]: false }));
      }
    });
  }, [orders, checkingStockMap, loadAllOrders, page, activeTab]);

  const handleTabChange = (tab) => {
    setActiveTab(tab);
    setPage(1);
  };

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

  const handleClearFilters = () => {
    setSearch('');
    setCustomer('');
    setDivision('');
    setOrderStatus('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setQuickFilter('all');
    setActiveTab('All Orders');
    setPage(1);
  };

  // KPI aggregates from API response
  const totalCount = summary?.totalCount ?? (pagination?.total || orders?.length || 0);
  const shortageCount = summary?.shortageCount ?? (orders ? orders.filter((o) => o.hasShortage).length : 0);
  const deliveredCount = summary?.deliveredCount ?? (orders ? orders.filter((o) => o.orderStatus === 'Delivered' || o.orderStatus === 'Closed').length : 0);
  const totalValue = summary?.totalValue ?? summary?.totalArchivedValue ?? (orders ? orders.reduce((sum, o) => sum + (o.totalOrderAmount || o.orderValue || 0), 0) : 0);

  return (
    <div className="space-y-6 pb-12">
      {/* Header & Title */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">All Orders</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Unified Master Listing of every unique order across all lifecycle stages with real-time Material Availability tracking.
          </p>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Unique Orders</p>
            <div className="rounded-lg bg-blue-50 p-2 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <Layers size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100">{formatNumber(totalCount)}</p>
          <p className="mt-1 text-[11px] text-slate-400">Master Order Database</p>
        </div>

        <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-4 shadow-sm dark:border-rose-900/60 dark:bg-rose-950/30">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-rose-800 dark:text-rose-300 font-semibold">Material Shortage Orders</p>
            <div className="rounded-lg bg-rose-100 p-2 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300">
              <AlertCircle size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-800 dark:text-rose-200">{formatNumber(shortageCount)}</p>
          <p className="mt-1 text-[11px] text-rose-700 dark:text-rose-300 font-medium">Requires stock transfer or procurement</p>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-sm dark:border-emerald-900/60 dark:bg-emerald-950/30">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300 font-semibold">Delivered Orders</p>
            <div className="rounded-lg bg-emerald-100 p-2 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
              <PackageCheck size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-800 dark:text-emerald-200">{formatNumber(deliveredCount)}</p>
          <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">Completed delivery cycle</p>
        </div>

        <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 shadow-sm dark:border-indigo-900/60 dark:bg-indigo-950/30">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-indigo-800 dark:text-indigo-300 font-semibold">Total Cumulative Value</p>
            <div className="rounded-lg bg-indigo-100 p-2 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
              <TrendingUp size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-indigo-900 dark:text-indigo-100">{formatCurrency(totalValue)}</p>
          <p className="mt-1 text-[11px] text-indigo-700 dark:text-indigo-300">Cumulative order value</p>
        </div>
      </div>

      {/* Filter Bar */}
      <CommonFilterBar
        showFilterButton={false}
        quickFilter={quickFilter}
        onQuickFilterChange={handleQuickFilterChange}
        search={search}
        onSearchChange={(v) => { setSearch(v); setPage(1); }}
        searchPlaceholder="Advanced Search: Customer Name, Order ID/PO, Quotation No, Division, Value..."
        customer={customer}
        onCustomerChange={(v) => { setCustomer(v); setPage(1); }}
        customerOptions={filterOptions.customers}
        division={division}
        onDivisionChange={(v) => { setDivision(v); setPage(1); }}
        divisionOptions={filterOptions.divisions}
        dateRange={dateRange}
        onDateRangeChange={handleDateRangeChange}
        dateFrom={dateFrom}
        onDateFromChange={(v) => { setDateFrom(v); setPage(1); }}
        dateTo={dateTo}
        onDateToChange={(v) => { setDateTo(v); setPage(1); }}
        onClear={handleClearFilters}
      />

      {/* Error / Loading / Content */}
      {error ? (
        <ErrorState message={error} onRetry={() => loadAllOrders(page, activeTab)} />
      ) : loading ? (
        <TableSkeleton rows={8} cols={8} />
      ) : orders && orders.length === 0 ? (
        <EmptyState
          title="No Orders Found"
          description="There are no orders matching your selected stage or filter criteria."
          actionLabel="Clear Filters"
          onAction={handleClearFilters}
        />
      ) : (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
                  <tr>
                    <th className="px-4 py-3.5">Customer Name</th>
                    <th className="px-4 py-3.5">Order ID / PO</th>
                    <th className="px-4 py-3.5">Quotation No</th>
                    <th className="px-4 py-3.5">Order Date</th>
                    <th className="px-4 py-3.5">Division</th>
                    <th className="px-4 py-3.5 text-center">Material Availability</th>
                    <th className="px-4 py-3.5 text-left">Total Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-slate-800 dark:text-slate-300">
                  {orders.map((row) => {
                    const hasShortage = row.hasShortage === true || (row.shortItemsCount && row.shortItemsCount > 0);
                    const isEvaluating = !!checkingStockMap[row.orderId];
                    const isPending = isEvaluating || row.materialAvailabilityStatus === 'Pending Check' || row.materialAvailabilityStatus === 'Stock Check Pending' || (row.pendingItemsCount > 0 && !hasShortage);
                    const availabilityText = row.materialAvailabilityText || (hasShortage ? `${row.shortItemsCount || 1} Item Short` : 'Material Available');

                    return (
                      <tr
                        key={row.orderId}
                        className="hover:bg-indigo-50/40 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                        onClick={() => navigateToOrderDetail(row.orderId)}
                      >
                        {/* Customer Name */}
                        <td className="px-4 py-3.5 font-semibold text-slate-900 dark:text-slate-100 max-w-[200px] truncate" title={row.customerName}>
                          {row.customerName || '—'}
                        </td>

                        {/* Order ID / PO */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className="inline-flex items-center rounded-md bg-indigo-50 dark:bg-indigo-950/60 px-2 py-0.5 text-xs font-mono font-bold text-indigo-700 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-800">
                            {row.orderNumber || row.customerPoNo || row.orderId}
                          </span>
                        </td>

                        {/* Quotation No */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {row.quotationNo ? (
                            <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-mono font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                              {row.quotationNo}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* Order Date */}
                        <td className="px-4 py-3.5 whitespace-nowrap text-slate-600 dark:text-slate-400 font-medium">
                          {formatDisplayDate(row.orderDate) || row.orderDate || '—'}
                        </td>

                        {/* Division */}
                        <td className="px-4 py-3.5 text-slate-600 dark:text-slate-400 whitespace-nowrap font-medium">
                          {row.division || '—'}
                        </td>

                        {/* MANDATORY LIGHT RED HIGHLIGHTED MATERIAL AVAILABILITY TABLE CELL */}
                        <td
                          style={
                            hasShortage
                              ? { backgroundColor: '#FEE2E2', color: '#991B1B', fontWeight: '700' }
                              : isPending
                                ? { backgroundColor: '#FEF3C7', color: '#92400E', fontWeight: '600' }
                                : { backgroundColor: '#ECFDF5', color: '#065F46', fontWeight: '600' }
                          }
                          className={cn(
                            "px-4 py-3.5 whitespace-nowrap text-xs text-center border-x",
                            hasShortage
                              ? "border-red-200 dark:border-red-900"
                              : isPending
                                ? "border-amber-200 dark:border-amber-900"
                                : "border-emerald-200 dark:border-emerald-900"
                          )}
                        >
                          <div className="flex flex-col items-center justify-center gap-0.5">
                            <div className="flex items-center gap-1.5 font-bold">
                              {hasShortage ? (
                                <AlertCircle size={14} className="text-red-700 shrink-0" />
                              ) : isPending ? (
                                <RefreshCw size={14} className="text-amber-700 shrink-0 animate-spin" />
                              ) : (
                                <CheckCircle2 size={14} className="text-emerald-700 shrink-0" />
                              )}
                              <span>{isEvaluating ? 'Evaluating Stock...' : (row.materialAvailabilityStatus || (hasShortage ? 'Material Required' : isPending ? 'Pending Check' : 'Available'))}</span>
                            </div>
                            {row.totalRequiredQty > 0 && (
                              <div className="text-[10px] opacity-90 font-mono tracking-tight">
                                Req: {row.totalRequiredQty} | Res: {row.totalReservedQty || 0} {hasShortage ? `| Short: ${row.totalShortQty || row.totalShort}` : ''}
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Total Amount */}
                        <td className="px-4 py-3.5 text-left font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap text-sm">
                          {formatCurrency(row.totalOrderAmount || row.orderValue)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pagination */}
          {pagination && (
            <Pagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              totalRecords={pagination.total}
              limit={pagination.limit}
              onPageChange={(p) => setPage(p)}
            />
          )}
        </div>
      )}
    </div>
  );
}
