'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { computePresetDates } from '@/lib/utils/datePresets';
import Pagination from '@/components/tables/Pagination';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';

const STATUS_OPTIONS = ['Pending', 'Partially Available', 'Available', 'Partially Arranged', 'Arranged', 'Completed', 'Cancelled'];

function statusBadgeClass(status) {
  switch (status) {
    case 'Available':
    case 'Completed':
      return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
    case 'Partially Available':
      return 'bg-cyan-50 text-cyan-700 ring-cyan-200';
    case 'Arranged':
      return 'bg-purple-50 text-purple-700 ring-purple-200';
    case 'Partially Arranged':
      return 'bg-blue-50 text-blue-700 ring-blue-200';
    case 'Pending':
      return 'bg-amber-50 text-amber-700 ring-amber-200';
    case 'Cancelled':
      return 'bg-rose-50 text-rose-700 ring-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 ring-slate-200';
  }
}

export default function MaterialRequestsPageClient() {
  const router = useRouter();
  const [materialRequests, setMaterialRequests] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);

  // Filter states
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [customer, setCustomer] = useState('');
  const [department, setDepartment] = useState('');
  const [mrStatus, setMrStatus] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [], departments: [], statuses: STATUS_OPTIONS });

  // Restore filter state from sessionStorage on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('O2D_STATE_materialRequests');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.search !== undefined) setSearch(parsed.search);
        if (parsed.customer !== undefined) setCustomer(parsed.customer);
        if (parsed.department !== undefined) setDepartment(parsed.department);
        if (parsed.mrStatus !== undefined) setMrStatus(parsed.mrStatus);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
  }, []);

  const navigateToMRDetail = (mrId) => {
    try {
      sessionStorage.setItem('O2D_STATE_materialRequests', JSON.stringify({
        page,
        search,
        customer,
        department,
        mrStatus,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/orders/material-requests/${mrId}`);
  };

  const seqRef = useRef(0);

  const loadMaterialRequests = useCallback(async (pageNum = 1) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (customer) params.set('customer', customer);
      if (department) params.set('department', department);
      if (mrStatus) params.set('status', mrStatus);
      if (dateRange) params.set('dateRange', dateRange);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);

      const res = await fetch(`/api/material-requests?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load material requests');
      if (seq !== seqRef.current) return;
      setMaterialRequests(json.data || []);
      setPagination(json.pagination || null);
      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
          departments: json.filterOptions.departments || [],
          statuses: STATUS_OPTIONS,
        });
      }
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err.message);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [debouncedSearch, customer, department, mrStatus, dateRange, dateFrom, dateTo]);

  useEffect(() => {
    loadMaterialRequests(page);
  }, [loadMaterialRequests, page]);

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
    setDepartment('');
    setMrStatus('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const visibleMRs = materialRequests || [];

  return (
    <div className="space-y-4">
      <CommonFilterBar
        stageTitle="Material Request Stage"
        search={search}
        onSearchChange={(val) => { setSearch(val); setPage(1); }}
        searchPlaceholder="Search MR ID, Order ID, Company, Material, Part No..."
        dateRange={dateRange}
        onDateRangeChange={handleDateRangeChange}
        dateFrom={dateFrom}
        onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
        dateTo={dateTo}
        onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
        dropdowns={[
          { key: 'customer', label: 'Company', value: customer, onChange: (val) => { setCustomer(val); setPage(1); }, options: filterOptions.customers },
          { key: 'department', label: 'Department', value: department, onChange: (val) => { setDepartment(val); setPage(1); }, options: filterOptions.departments },
          { key: 'mrStatus', label: 'Status', value: mrStatus, onChange: (val) => { setMrStatus(val); setPage(1); }, options: filterOptions.statuses },
        ]}
        onClearFilters={handleClearFilters}
        onApplyFilters={() => loadMaterialRequests(1)}
        onRefresh={() => loadMaterialRequests(page)}
        loading={loading}
      />

      {error ? (
        <ErrorState message={error} onRetry={loadMaterialRequests} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={8} />
        </div>
      ) : visibleMRs.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title="No material requests found"
            description="Material Requests track procurement and arrangement progress for orders in Material Required status."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-3.5 py-3">Company / Customer</th>
                <th className="px-3.5 py-3 text-left">Items (Arranged/Total)</th>
                <th className="px-3.5 py-3 text-left">Arrangement Progress</th>
                <th className="px-3.5 py-3 text-left">Shortage Qty</th>
                <th className="px-3.5 py-3">Status</th>
                <th className="px-3.5 py-3">Priority</th>
                <th className="px-3.5 py-3">Request Date</th>
                <th className="px-3.5 py-3">ETA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white text-xs">
              {visibleMRs.map((mr) => {
                const totalItems = mr.totalItems || (mr.items ? mr.items.length : 1);
                const arrangedItems = mr.arrangedItems || 0;
                const pendingItems = mr.pendingItems !== undefined ? mr.pendingItems : Math.max(0, totalItems - arrangedItems);
                const progressPercentage = mr.progressPercentage !== undefined ? mr.progressPercentage : (totalItems > 0 ? Math.round((arrangedItems / totalItems) * 100) : 0);
                const progressText = mr.arrangementProgress || `${arrangedItems}/${totalItems}`;

                return (
                  <tr
                    key={mr.mrId}
                    className="hover:bg-slate-50 cursor-pointer"
                    onClick={() => navigateToMRDetail(mr.mrId)}
                  >
                    <td className="px-3.5 py-3 font-medium text-slate-800 max-w-[200px] truncate" title={mr.customerName}>
                      {mr.customerName || '—'}
                    </td>
                    <td className="px-3.5 py-3 text-left font-mono font-medium text-slate-700 whitespace-nowrap">
                      <span className="text-emerald-700 font-bold">{arrangedItems}</span>
                      <span className="text-slate-400"> / </span>
                      <span>{totalItems}</span>
                      <span className="text-[10px] text-slate-400 block font-sans">
                        ({pendingItems} pending)
                      </span>
                    </td>
                    <td className="px-3.5 py-3 min-w-[140px]">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={cn(
                              'h-full transition-all duration-300',
                              progressPercentage === 100 ? 'bg-emerald-500' : 'bg-indigo-600'
                            )}
                            style={{ width: `${progressPercentage}%` }}
                          />
                        </div>
                        <span className="text-[11px] font-mono font-semibold text-slate-700 min-w-[32px]">
                          {progressText}
                        </span>
                      </div>
                    </td>
                    <td className="px-3.5 py-3 text-left font-bold text-rose-600">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200">
                        {formatNumber(mr.shortQty)}
                      </span>
                    </td>
                    <td className="px-3.5 py-3 whitespace-nowrap">
                      <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(mr.status || 'Pending'))}>
                        {mr.status || 'Pending'}
                      </span>
                    </td>
                    <td className="px-3.5 py-3 whitespace-nowrap font-medium text-slate-700">
                      {mr.priority || 'Normal'}
                    </td>
                    <td className="px-3.5 py-3 whitespace-nowrap text-slate-600">
                      {mr.requestDate ? formatDisplayDate(mr.requestDate) : '—'}
                    </td>
                    <td className="px-3.5 py-3 whitespace-nowrap text-slate-600 font-mono text-[11px]">
                      {mr.estimatedTimeArrival ? formatDisplayDate(mr.estimatedTimeArrival) : '—'}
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
