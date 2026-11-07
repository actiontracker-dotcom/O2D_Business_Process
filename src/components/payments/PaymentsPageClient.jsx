'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw, Eye } from 'lucide-react';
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
const STATUS_TABS = ['Active Payments', 'All Payments (History)', ...LIFECYCLE_TABS];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function PaymentsPageClient() {
  const router = useRouter();
  const { role, moduleAccess } = useSession();
  const user = { role, moduleAccess };
  const [payments, setPayments] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('Active Payments');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);

  // Filter states
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [customer, setCustomer] = useState('');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('');
  const [paymentModeFilter, setPaymentModeFilter] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [], statuses: [], modes: [] });

  // Restore filter state from sessionStorage on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('O2D_STATE_payments');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.search !== undefined) setSearch(parsed.search);
        if (parsed.customer !== undefined) setCustomer(parsed.customer);
        if (parsed.paymentStatusFilter !== undefined) setPaymentStatusFilter(parsed.paymentStatusFilter);
        if (parsed.paymentModeFilter !== undefined) setPaymentModeFilter(parsed.paymentModeFilter);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.activeTab !== undefined) setActiveTab(parsed.activeTab);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
  }, []);

  const navigateToPaymentDetail = (paymentId) => {
    try {
      sessionStorage.setItem('O2D_STATE_payments', JSON.stringify({
        page,
        activeTab,
        search,
        customer,
        paymentStatusFilter,
        paymentModeFilter,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/payments/${paymentId}`);
  };

  const seqRef = useRef(0);

  const loadPayments = useCallback(async (pageNum = 1) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });
      params.set('status', activeTab === 'Active Payments' ? 'active' : 'all');
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (customer) params.set('customer', customer);
      if (paymentStatusFilter) params.set('paymentStatus', paymentStatusFilter);
      if (paymentModeFilter) params.set('paymentMode', paymentModeFilter);
      if (dateRange) params.set('dateRange', dateRange);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);

      const res = await fetch(`/api/payments?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load payments');
      if (seq !== seqRef.current) return;
      setPayments(json.data || []);
      setPagination(json.pagination || null);
      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
          statuses: json.filterOptions.statuses || [],
          modes: json.filterOptions.modes || [],
        });
      }
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err.message);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [activeTab, debouncedSearch, customer, paymentStatusFilter, paymentModeFilter, dateRange, dateFrom, dateTo]);

  useEffect(() => {
    loadPayments(page);
  }, [loadPayments, page]);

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
    setPaymentStatusFilter('');
    setPaymentModeFilter('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const visiblePayments = payments || [];

  return (
    <div className="space-y-4">
      <CommonFilterBar
        stageTitle="Active Payments Stage"
        search={search}
        onSearchChange={(val) => { setSearch(val); setPage(1); }}
        searchPlaceholder="Search Payment ID, Invoice ID, Order ID, Company, Ref..."
        dateRange={dateRange}
        onDateRangeChange={handleDateRangeChange}
        dateFrom={dateFrom}
        onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
        dateTo={dateTo}
        onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
        dropdowns={[
          { key: 'customer', label: 'Company / Customer', value: customer, onChange: (val) => { setCustomer(val); setPage(1); }, options: filterOptions.customers },
          { key: 'paymentStatus', label: 'Payment Status', value: paymentStatusFilter, onChange: (val) => { setPaymentStatusFilter(val); setPage(1); }, options: filterOptions.statuses },
          { key: 'paymentMode', label: 'Payment Mode', value: paymentModeFilter, onChange: (val) => { setPaymentModeFilter(val); setPage(1); }, options: filterOptions.modes },
        ]}
        onClearFilters={handleClearFilters}
        onApplyFilters={() => loadPayments(1)}
        onRefresh={() => loadPayments(page)}
        loading={loading}
      />

      {error ? (
        <ErrorState message={error} onRetry={loadPayments} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={8} />
        </div>
      ) : visiblePayments.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title="No payments found"
            description="Payments are recorded against Invoices from the Invoice detail page."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Payment Date</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3">Order Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visiblePayments.map((p) => (
                <tr key={p.paymentId} className="hover:bg-slate-50 cursor-pointer" onClick={() => navigateToPaymentDetail(p.paymentId)}>
                  <td className="px-4 py-3 text-slate-700">{p.customerName || p.customerId || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {p.paymentDate ? formatDisplayDate(p.paymentDate) : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-800">{formatCurrency(p.paymentAmount)}</td>
                  <td className="px-4 py-3 text-slate-600">{p.paymentMode || '—'}</td>
                  <td className="px-4 py-3">
                    {p.orderLifecycle ? (
                      <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(p.orderLifecycle))}>
                        {p.orderLifecycle}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => navigateToPaymentDetail(p.paymentId)}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors font-medium"
                      title="View details"
                    >
                      <Eye size={14} />
                    </button>
                  </td>
                </tr>
              ))}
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
