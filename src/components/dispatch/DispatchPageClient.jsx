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
  const [readyForDispatch, setReadyForDispatch] = useState([]);
  const [warning, setWarning] = useState('');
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
      setReadyForDispatch(json.readyForDispatch || []);
      setWarning(json.warning || '');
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
      <div className="flex flex-wrap items-center gap-2">
        {['Active Dispatch', 'All Dispatch (History)'].map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => { setActiveTab(tab); setPage(1); }}
            className={cn(
              'rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors',
              activeTab === tab
                ? 'bg-blue-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
            )}
          >
            {tab}
          </button>
        ))}
      </div>
      <CommonFilterBar
        stageTitle={activeTab === 'Active Dispatch' ? 'Active Dispatch Stage' : 'All Dispatches'}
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

      {warning && (
        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 flex items-center justify-between gap-2">
          <span>Warning: {warning}</span>
          <button type="button" onClick={() => loadDispatches(page)} className="underline font-semibold shrink-0">Retry</button>
        </div>
      )}

      {!loading && !error && readyForDispatch.length > 0 && (
        <div className="table-shell overflow-hidden rounded-xl border border-blue-200 bg-white shadow-sm">
          <div className="border-b border-blue-100 bg-blue-50/80 px-4 py-2.5 flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wide text-blue-900">
              Invoices Ready for Dispatch ({readyForDispatch.length})
            </h2>
            <span className="text-[11px] text-blue-700">Click an invoice to confirm dispatch</span>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2.5">Invoice No</th>
                  <th className="px-4 py-2.5">Order ID</th>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Invoice Date</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-4 py-2.5">Pending Qty</th>
                  <th className="px-4 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {readyForDispatch.map((inv) => (
                  <tr
                    key={inv.invoiceId}
                    className="hover:bg-blue-50/40 cursor-pointer"
                    onClick={() => router.push(`/invoices/${inv.invoiceId}`)}
                  >
                    <td className="px-4 py-2.5 font-mono font-semibold text-blue-700">{inv.invoiceNumber}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{inv.orderId}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{inv.customerName || inv.customerId || '—'}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">{inv.invoiceDate ? formatDisplayDate(inv.invoiceDate) : '—'}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{formatCurrency(inv.totalInvoiceAmount)}</td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                        {inv.remainingQty} / {inv.invoicedQty} Pending
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); router.push(`/invoices/${inv.invoiceId}`); }}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        Dispatch Batch →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {error ? (
        <ErrorState message={error} onRetry={loadDispatches} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={8} />
        </div>
      ) : visibleDispatches.length === 0 ? (
        readyForDispatch.length === 0 ? (
          <div className="table-shell">
            <EmptyState
              title="No dispatches found"
              description="Dispatches are created from eligible Orders via the Orders or Invoices page."
            />
          </div>
        ) : null
      ) : (
        <div className="table-shell overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3 text-right">Dispatch Qty</th>
                <th className="px-4 py-3">Transporter</th>
                <th className="px-4 py-3">LR Number</th>
                <th className="px-4 py-3">Vehicle Number</th>
                <th className="px-4 py-3">Dispatch Date</th>
                <th className="px-4 py-3 text-left">Payment Status / Outstanding</th>
                <th className="px-4 py-3">Order Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleDispatches.map((d) => {
                const fin = d.financialSummary || { status: 'UNPAID', outstandingAmount: 0, label: 'Unpaid' };
                return (
                  <tr key={d.dispatchId} className="hover:bg-slate-50 cursor-pointer" onClick={() => navigateToDispatchDetail(d.dispatchId)}>
                    <td className="px-4 py-3 text-slate-700 font-medium">{d.customerName || d.customerId || '—'}</td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900 whitespace-nowrap">
                      {formatNumber(d.dispatchQty || 0)}
                    </td>
                    <td className="px-4 py-3 text-slate-700 font-medium">{d.transporter || '—'}</td>
                    <td className="px-4 py-3 text-slate-600 font-mono text-xs whitespace-nowrap">{d.lrNumber || '—'}</td>
                    <td className="px-4 py-3 text-slate-600 font-mono text-xs whitespace-nowrap">{d.vehicleNumber || '—'}</td>
                    <td className="px-4 py-3 text-slate-600 text-xs whitespace-nowrap">
                      {d.dispatchDate ? (formatDisplayDate(d.dispatchDate) || d.dispatchDate) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-left">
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
