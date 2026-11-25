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
const STATUS_TABS = ['Active Delivery', 'Delivered History', 'All Delivery (History)', ...LIFECYCLE_TABS];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function DeliveryPageClient() {
  const router = useRouter();
  const { role, moduleAccess } = useSession();
  const user = { role, moduleAccess };
  const [deliveries, setDeliveries] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('Active Delivery');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);

  // Filter states
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [customer, setCustomer] = useState('');
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [], statuses: [] });

  // Restore filter state from sessionStorage on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('O2D_STATE_delivery');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.search !== undefined) setSearch(parsed.search);
        if (parsed.customer !== undefined) setCustomer(parsed.customer);
        if (parsed.deliveryStatusFilter !== undefined) setDeliveryStatusFilter(parsed.deliveryStatusFilter);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.activeTab !== undefined) setActiveTab(parsed.activeTab);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
  }, []);

  const navigateToDeliveryDetail = (deliveryId) => {
    try {
      sessionStorage.setItem('O2D_STATE_delivery', JSON.stringify({
        page,
        activeTab,
        search,
        customer,
        deliveryStatusFilter,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/delivery/${deliveryId}`);
  };

  const seqRef = useRef(0);

  const loadDeliveries = useCallback(async (pageNum = 1) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });
      params.set('status', activeTab === 'Active Delivery' ? 'active' : 'all');
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (customer) params.set('customer', customer);
      if (deliveryStatusFilter) params.set('deliveryStatus', deliveryStatusFilter);
      if (dateRange) params.set('dateRange', dateRange);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);

      const res = await fetch(`/api/delivery?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load deliveries');
      if (seq !== seqRef.current) return;
      setDeliveries(json.data || []);
      setPagination(json.pagination || null);
      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
          statuses: json.filterOptions.statuses || [],
        });
      }
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err.message);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [activeTab, debouncedSearch, customer, deliveryStatusFilter, dateRange, dateFrom, dateTo]);

  useEffect(() => {
    loadDeliveries(page);
  }, [loadDeliveries, page]);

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
    setDeliveryStatusFilter('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const visibleDeliveries = deliveries || [];

  return (
    <div className="space-y-4">
      <CommonFilterBar
        stageTitle="Active Delivery Stage"
        search={search}
        onSearchChange={(val) => { setSearch(val); setPage(1); }}
        searchPlaceholder="Search Delivery ID, Order ID, Dispatch ID, Customer, POD..."
        dateRange={dateRange}
        onDateRangeChange={handleDateRangeChange}
        dateFrom={dateFrom}
        onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
        dateTo={dateTo}
        onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
        dropdowns={[
          { key: 'customer', label: 'Company / Customer', value: customer, onChange: (val) => { setCustomer(val); setPage(1); }, options: filterOptions.customers },
          { key: 'deliveryStatus', label: 'Delivery Status', value: deliveryStatusFilter, onChange: (val) => { setDeliveryStatusFilter(val); setPage(1); }, options: filterOptions.statuses },
        ]}
        onClearFilters={handleClearFilters}
        onApplyFilters={() => loadDeliveries(1)}
        onRefresh={() => loadDeliveries(page)}
        loading={loading}
      />

      {error ? (
        <ErrorState message={error} onRetry={loadDeliveries} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={9} />
        </div>
      ) : visibleDeliveries.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title="No deliveries found"
            description="Deliveries are created from Dispatched orders via the Dispatch page."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Delivery Date</th>
                <th className="px-4 py-3">Transporter</th>
                <th className="px-4 py-3">Vehicle No</th>
                <th className="px-4 py-3">LR No</th>
                <th className="px-4 py-3">Address</th>
                <th className="px-4 py-3">Received By</th>
                <th className="px-4 py-3 text-left">Payment Status / Outstanding</th>
                <th className="px-4 py-3">Order Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleDeliveries.map((d) => {
                const fin = d.financialSummary || { status: 'UNPAID', outstandingAmount: 0, label: 'Unpaid' };
                return (
                  <tr key={d.deliveryId} className="hover:bg-slate-50 cursor-pointer" onClick={() => navigateToDeliveryDetail(d.deliveryId)}>
                    <td className="px-4 py-3 text-slate-700 font-medium">{d.customerName || d.customerId || '—'}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{d.deliveryDate ? formatDisplayDate(d.deliveryDate) : '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{d.transporter || '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{d.vehicleNumber || '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{d.lrNumber || '—'}</td>
                    <td className="px-4 py-3 text-slate-600 max-w-[200px] truncate" title={d.address || '—'}>{d.address || '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{d.receivedBy || '—'}</td>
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
