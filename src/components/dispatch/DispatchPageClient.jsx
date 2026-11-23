'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { moduleCanAct, LIFECYCLE_TABS, LIFECYCLE_BADGE_CLASS } from '@/lib/orders/orderLifecycle';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { computePresetDates } from '@/lib/utils/datePresets';
import Pagination from '@/components/tables/Pagination';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';

// Single master Order Lifecycle Status — identical on every module page.
const STATUS_TABS = ['Active Dispatch', 'All Dispatch (History)', ...LIFECYCLE_TABS];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function DispatchPageClient() {
  const router = useRouter();
  const { role, moduleAccess } = useSession();
  const user = { role, moduleAccess };
  const [dispatches, setDispatches] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('Active Dispatch');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);

  // Filter states
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [customer, setCustomer] = useState('');
  const [transporterFilter, setTransporterFilter] = useState('');
  const [dispatchStatusFilter, setDispatchStatusFilter] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [], transporters: [], statuses: [] });

  // Restore filter state from sessionStorage on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('O2D_STATE_dispatch');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.search !== undefined) setSearch(parsed.search);
        if (parsed.customer !== undefined) setCustomer(parsed.customer);
        if (parsed.transporterFilter !== undefined) setTransporterFilter(parsed.transporterFilter);
        if (parsed.dispatchStatusFilter !== undefined) setDispatchStatusFilter(parsed.dispatchStatusFilter);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.activeTab !== undefined) setActiveTab(parsed.activeTab);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
  }, []);

  const navigateToDispatchDetail = (dispatchId) => {
    try {
      sessionStorage.setItem('O2D_STATE_dispatch', JSON.stringify({
        page,
        activeTab,
        search,
        customer,
        transporterFilter,
        dispatchStatusFilter,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/dispatch/${dispatchId}`);
  };

  const seqRef = useRef(0);

  const loadDispatches = useCallback(async (pageNum = 1) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });
      params.set('status', activeTab === 'Active Dispatch' ? 'active' : 'all');
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (customer) params.set('customer', customer);
      if (transporterFilter) params.set('transporter', transporterFilter);
      if (dispatchStatusFilter) params.set('dispatchStatus', dispatchStatusFilter);
      if (dateRange) params.set('dateRange', dateRange);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);

      const res = await fetch(`/api/dispatch?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load dispatches');
      if (seq !== seqRef.current) return;
      setDispatches(json.data || []);
      setPagination(json.pagination || null);
      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
          transporters: json.filterOptions.transporters || [],
          statuses: json.filterOptions.statuses || [],
        });
      }
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err.message);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [activeTab, debouncedSearch, customer, transporterFilter, dispatchStatusFilter, dateRange, dateFrom, dateTo]);

  useEffect(() => {
    loadDispatches(page);
  }, [loadDispatches, page]);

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
    setTransporterFilter('');
    setDispatchStatusFilter('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const visibleDispatches = dispatches || [];

  return (
    <div className="space-y-4">
      <CommonFilterBar
        stageTitle="Active Dispatch Stage"
        search={search}
        onSearchChange={(val) => { setSearch(val); setPage(1); }}
        searchPlaceholder="Search Dispatch ID, Order ID, Transporter, LR No, Vehicle..."
        dateRange={dateRange}
        onDateRangeChange={handleDateRangeChange}
        dateFrom={dateFrom}
        onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
        dateTo={dateTo}
        onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
        dropdowns={[
          { key: 'customer', label: 'Company / Customer', value: customer, onChange: (val) => { setCustomer(val); setPage(1); }, options: filterOptions.customers },
          { key: 'transporter', label: 'Transporter', value: transporterFilter, onChange: (val) => { setTransporterFilter(val); setPage(1); }, options: filterOptions.transporters },
          { key: 'dispatchStatus', label: 'Dispatch Status', value: dispatchStatusFilter, onChange: (val) => { setDispatchStatusFilter(val); setPage(1); }, options: filterOptions.statuses },
        ]}
        onClearFilters={handleClearFilters}
        onApplyFilters={() => loadDispatches(1)}
        onRefresh={() => loadDispatches(page)}
        loading={loading}
      />

      {error ? (
        <ErrorState message={error} onRetry={loadDispatches} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={8} />
        </div>
      ) : visibleDispatches.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title="No dispatches found"
            description="Dispatches are created from eligible Orders via the Orders or Invoices page."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Dispatch Number</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Transporter</th>
                <th className="px-4 py-3 text-right">Payment Status / Outstanding</th>
                <th className="px-4 py-3">Order Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleDispatches.map((d) => {
                const fin = d.financialSummary || { status: 'UNPAID', outstandingAmount: 0, label: 'Unpaid' };
                return (
                  <tr key={d.dispatchId} className="hover:bg-slate-50 cursor-pointer" onClick={() => navigateToDispatchDetail(d.dispatchId)}>
                    <td className="px-4 py-3 font-medium text-slate-800">{d.dispatchNumber || '—'}</td>
                    <td className="px-4 py-3 text-slate-700 font-medium">{d.customerName || d.customerId || '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{d.transporter || '—'}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      {fin.status === 'PAID' ? (
                        <span className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200">
                          Fully Paid
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200">
                          {formatCurrency(fin.outstandingAmount || fin.totalAmount || 0)} Pending
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {d.orderLifecycle ? (
                        <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(d.orderLifecycle))}>
                          {d.orderLifecycle}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {pagination && pagination.totalPages > 1 && (
            <div className="border-t border-slate-200 px-4 py-3">
              <Pagination
                page={pagination.page}
                totalPages={pagination.totalPages}
                total={pagination.total}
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
