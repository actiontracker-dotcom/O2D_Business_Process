'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  RefreshCw, PackageCheck, XCircle, FileText, CheckCircle2,
  Calendar, Building2, User, Search, Filter, X, ArrowRight,
  TrendingUp, Layers, HelpCircle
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

const STATUS_TABS = ['All Orders', 'Delivered', 'Cancelled'];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function AllOrdersPageClient() {
  const router = useRouter();
  const [orders, setOrders] = useState(null);
  const [archiveSummary, setArchiveSummary] = useState(null);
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
  const [finalStatus, setFinalStatus] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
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
        if (parsed.finalStatus !== undefined) setFinalStatus(parsed.finalStatus);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.activeTab !== undefined) setActiveTab(parsed.activeTab);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
  }, []);

  const navigateToArchiveDetail = (orderId) => {
    try {
      sessionStorage.setItem('O2D_STATE_allOrders', JSON.stringify({
        page,
        activeTab,
        search,
        customer,
        division,
        finalStatus,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/orders/all/${orderId}`);
  };

  const filtersRef = useRef({ search: debouncedSearch, customer, division, finalStatus, dateRange, dateFrom, dateTo });
  filtersRef.current = { search: debouncedSearch, customer, division, finalStatus, dateRange, dateFrom, dateTo };

  const seqRef = useRef(0);

  const loadArchiveOrders = useCallback(async (pageNum = 1, tab = activeTab) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const { search: fSearch, customer: fCustomer, division: fDivision, finalStatus: fFinalStatus, dateRange: fDateRange, dateFrom: fDateFrom, dateTo: fDateTo } = filtersRef.current;
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });

      // All orders archive mode
      params.set('status', 'archive');

      if (tab === 'Delivered') {
        params.set('orderStatus', 'Delivered');
      } else if (tab === 'Cancelled') {
        params.set('orderStatus', 'Cancelled');
      } else if (fFinalStatus) {
        params.set('orderStatus', fFinalStatus);
      }

      if (fSearch) params.set('search', fSearch);
      if (fCustomer) params.set('customer', fCustomer);
      if (fDivision) params.set('division', fDivision);
      if (fDateRange) params.set('dateRange', fDateRange);
      if (fDateFrom) params.set('dateFrom', fDateFrom);
      if (fDateTo) params.set('dateTo', fDateTo);

      const res = await fetch(`/api/orders?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load archived orders');
      if (seq !== seqRef.current) return;

      setOrders(json.data || []);
      setPagination(json.pagination || null);
      if (json.summary) {
        setArchiveSummary(json.summary);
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
  }, [activeTab]);

  useEffect(() => {
    loadArchiveOrders(page, activeTab);
  }, [loadArchiveOrders, page, activeTab, debouncedSearch, customer, division, finalStatus, dateRange, dateFrom, dateTo]);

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

  const handleClearFilters = () => {
    setSearch('');
    setCustomer('');
    setDivision('');
    setFinalStatus('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  // KPI aggregates from API response (calculated across all archived DB records)
  const totalCount = archiveSummary?.totalCount ?? (pagination?.total || orders?.length || 0);
  const deliveredCount = archiveSummary?.deliveredCount ?? (orders ? orders.filter((o) => o.orderStatus === 'Delivered' || o.orderStatus === 'Closed').length : 0);
  const cancelledCount = archiveSummary?.cancelledCount ?? (orders ? orders.filter((o) => o.orderStatus === 'Cancelled').length : 0);
  const totalValue = archiveSummary?.totalArchivedValue ?? (orders ? orders.reduce((sum, o) => sum + (o.totalOrderAmount || o.orderValue || 0), 0) : 0);

  return (
    <div className="space-y-6 pb-12">
      {/* Header & Title */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">All Orders History</h1>
          <p className="mt-1 text-sm text-slate-500">
            Complete historical record of every order across all lifecycle stages with full Material Request history.
          </p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Total Archived Orders</p>
            <div className="rounded-lg bg-blue-50 p-2 text-blue-600">
              <Layers size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{formatNumber(totalCount)}</p>
          <p className="mt-1 text-[11px] text-slate-400">Delivered & Cancelled records</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Delivered Orders</p>
            <div className="rounded-lg bg-emerald-50 p-2 text-emerald-600">
              <PackageCheck size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-700">{formatNumber(deliveredCount)}</p>
          <p className="mt-1 text-[11px] text-emerald-600 font-medium">Successfully completed</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Cancelled Orders</p>
            <div className="rounded-lg bg-rose-50 p-2 text-rose-600">
              <XCircle size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-700">{formatNumber(cancelledCount)}</p>
          <p className="mt-1 text-[11px] text-rose-600 font-medium">Cancelled at any stage</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Total Archived Value</p>
            <div className="rounded-lg bg-indigo-50 p-2 text-indigo-600">
              <TrendingUp size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-indigo-900">{formatCurrency(totalValue)}</p>
          <p className="mt-1 text-[11px] text-slate-400">Cumulative order value</p>
        </div>
      </div>

      {/* Tabs with Counts */}
      <div className="border-b border-slate-200">
        <nav className="-mb-px flex space-x-4 overflow-x-auto">
          {STATUS_TABS.map((tab) => {
            const active = activeTab === tab;
            const count = tab === 'All Orders'
              ? archiveSummary?.totalCount
              : tab === 'Delivered'
                ? archiveSummary?.deliveredCount
                : tab === 'Cancelled'
                  ? archiveSummary?.cancelledCount
                  : null;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => handleTabChange(tab)}
                className={cn(
                  'flex items-center gap-2 whitespace-nowrap border-b-2 py-3 text-sm font-medium transition-colors cursor-pointer',
                  active
                    ? 'border-blue-600 text-blue-600 font-semibold'
                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700'
                )}
              >
                <span>{tab}</span>
                {count !== undefined && count !== null && (
                  <span
                    className={cn(
                      'inline-flex items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold ring-1 ring-inset',
                      active
                        ? 'bg-blue-100 text-blue-700 ring-blue-300'
                        : 'bg-slate-100 text-slate-600 ring-slate-200'
                    )}
                  >
                    {formatNumber(count)}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Filter Bar */}
      <CommonFilterBar
        search={search}
        onSearchChange={(v) => { setSearch(v); setPage(1); }}
        searchPlaceholder="Search by Order ID, Customer, Division, Part..."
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
        <ErrorState message={error} onRetry={() => loadArchiveOrders(page, activeTab)} />
      ) : loading ? (
        <TableSkeleton rows={8} cols={9} />
      ) : orders && orders.length === 0 ? (
        <EmptyState
          title="No Archived Orders Found"
          description="There are no Delivered or Cancelled orders matching your selected criteria."
          actionLabel="Clear Filters"
          onAction={handleClearFilters}
        />
      ) : (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">Customer Name</th>
                    <th className="px-4 py-3">Order Date</th>
                    <th className="px-4 py-3">Division</th>
                    <th className="px-4 py-3">Final Status</th>
                    <th className="px-4 py-3 text-right">Order Amount</th>
                    <th className="px-4 py-3 text-right">Payment Status / Outstanding</th>
                    <th className="px-4 py-3">Product / Summary</th>
                    <th className="px-4 py-3">Completed / Cancelled Date</th>
                    <th className="px-4 py-3">Reason / Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {orders.map((row) => {
                    const isCancelled = row.orderStatus === 'Cancelled';
                    const fin = row.financialSummary || { status: 'UNPAID', outstandingAmount: 0, label: 'Unpaid' };

                    return (
                      <tr key={row.orderId} className="hover:bg-slate-50/80 transition-colors cursor-pointer" onClick={() => navigateToArchiveDetail(row.orderId)}>
                        <td className="px-4 py-3 font-semibold text-slate-900 max-w-[180px] truncate" title={row.customerName}>
                          {row.customerName || '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-slate-500">
                          {formatDisplayDate(row.orderDate) || row.orderDate || '—'}
                        </td>
                        <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                          {row.division || '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(row.orderStatus))}>
                            {isCancelled ? <XCircle size={12} /> : <CheckCircle2 size={12} />}
                            {row.orderStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-900 whitespace-nowrap">
                          {formatCurrency(row.totalOrderAmount || row.orderValue)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {isCancelled ? (
                            <span className="text-slate-400">—</span>
                          ) : fin.status === 'PAID' ? (
                            <span className="inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200">
                              Fully Paid
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200">
                              {formatCurrency(fin.outstandingAmount || fin.totalAmount || 0)} Pending
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 max-w-[200px] truncate text-slate-600" title={row.productSummary}>
                          {row.productSummary || '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-slate-500">
                          {isCancelled
                            ? (formatDisplayDate(row.cancellationDate) || row.cancellationDate || '—')
                            : (formatDisplayDate(row.deliveryCompletedDate) || row.deliveryCompletedDate || '—')}
                        </td>
                        <td className="px-4 py-3 max-w-[180px] truncate text-slate-500" title={row.cancellationReason}>
                          {isCancelled ? (row.cancellationReason || 'Cancelled') : 'Delivery Completed'}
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
