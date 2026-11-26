'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight, Package, Truck, CheckCircle2, Clock } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { computePresetDates } from '@/lib/utils/datePresets';
import Pagination from '@/components/tables/Pagination';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { LIFECYCLE_BADGE_CLASS } from '@/lib/orders/orderLifecycle';

export default function PartialDeliverPageClient() {
  const router = useRouter();
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);

  // Filter states
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [customer, setCustomer] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [] });

  const seqRef = useRef(0);

  const loadPartialDeliveries = useCallback(async (pageNum = 1) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (customer) params.set('customer', customer);
      if (dateRange) params.set('dateRange', dateRange);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);

      const res = await fetch(`/api/partial-deliver?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load partial deliveries');
      if (seq !== seqRef.current) return;
      setData(json.data || []);
      setPagination(json.pagination || null);
      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
        });
      }
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err.message);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [debouncedSearch, customer, dateRange, dateFrom, dateTo]);

  useEffect(() => {
    loadPartialDeliveries(page);
  }, [loadPartialDeliveries, page]);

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
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const navigateToDetail = (orderId) => {
    router.push(`/partial-deliver/${orderId}`);
  };

  return (
    <div className="space-y-4">
      <CommonFilterBar
        stageTitle="Partial Deliver Stage"
        search={search}
        onSearchChange={(val) => { setSearch(val); setPage(1); }}
        searchPlaceholder="Search Order ID, Customer Name..."
        dateRange={dateRange}
        onDateRangeChange={handleDateRangeChange}
        dateFrom={dateFrom}
        onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
        dateTo={dateTo}
        onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
        dropdowns={[
          { key: 'customer', label: 'Company / Customer', value: customer, onChange: (val) => { setCustomer(val); setPage(1); }, options: filterOptions.customers },
        ]}
        onClearFilters={handleClearFilters}
        onApplyFilters={() => loadPartialDeliveries(1)}
        onRefresh={() => loadPartialDeliveries(page)}
        loading={loading}
      />

      {error ? (
        <ErrorState message={error} onRetry={() => loadPartialDeliveries(page)} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={12} />
        </div>
      ) : data.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title="No partial delivery orders found"
            description="Orders with partial deliveries or pending quantities will appear here."
          />
        </div>
      ) : (
        <div className="table-shell">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3">Customer Name</th>
                  <th className="px-4 py-3">Order Number</th>
                  <th className="px-4 py-3">Order Date</th>
                  <th className="px-4 py-3 text-right">Total Products</th>
                  <th className="px-4 py-3 text-right">Dispatched</th>
                  <th className="px-4 py-3 text-right">Delivered</th>
                  <th className="px-4 py-3 text-right">Pending Dispatch</th>
                  <th className="px-4 py-3 text-right">In Transit</th>
                  <th className="px-4 py-3 text-right">Pending Delivery</th>
                  <th className="px-4 py-3">Payment Status</th>
                  <th className="px-4 py-3">Order Status</th>
                  <th className="px-4 py-3">Last Dispatch Date</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {data.map((item) => (
                  <tr
                    key={item.orderId}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                    onClick={() => navigateToDetail(item.orderId)}
                  >
                    <td className="px-4 py-3 text-slate-800 font-medium">{item.customerName || '—'}</td>
                    <td className="px-4 py-3 font-mono text-slate-900 font-semibold">{item.orderNumber}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDisplayDate(item.orderDate)}</td>
                    <td className="px-4 py-3 text-right font-medium text-slate-800">{formatNumber(item.totalProducts)}</td>
                    <td className="px-4 py-3 text-right font-medium text-blue-600">{formatNumber(item.dispatchedQuantity)}</td>
                    <td className="px-4 py-3 text-right font-medium text-emerald-600">{formatNumber(item.deliveredQuantity)}</td>
                    <td className="px-4 py-3 text-right font-medium text-amber-600">{formatNumber(item.pendingDispatch)}</td>
                    <td className="px-4 py-3 text-right font-medium text-purple-600">{formatNumber(item.inTransit)}</td>
                    <td className="px-4 py-3 text-right font-medium text-rose-600">{formatNumber(item.pendingDelivery)}</td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          'inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
                          item.paymentStatus === 'Fully Paid'
                            ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                            : 'bg-amber-50 text-amber-700 ring-amber-200'
                        )}
                      >
                        {item.paymentStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          'inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset',
                          LIFECYCLE_BADGE_CLASS[item.orderStatus] || 'bg-slate-100 text-slate-600 ring-slate-200'
                        )}
                      >
                        {item.orderStatus}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{item.lastDispatchDate ? formatDisplayDate(item.lastDispatchDate) : '—'}</td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigateToDetail(item.orderId);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm transition-all hover:border-[#2F6FEB] hover:bg-blue-50 hover:text-[#2F6FEB]"
                      >
                        View Details
                        <ChevronRight size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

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
