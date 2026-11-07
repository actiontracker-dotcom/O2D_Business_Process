'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw, Eye } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { LIFECYCLE_TABS, LIFECYCLE_BADGE_CLASS } from '@/lib/orders/orderLifecycle';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { computePresetDates } from '@/lib/utils/datePresets';
import Pagination from '@/components/tables/Pagination';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';

// Single master Order Lifecycle Status — identical on every module page.
const STATUS_TABS = ['All', ...LIFECYCLE_TABS];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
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
  const [filterOptions, setFilterOptions] = useState({ customers: [], departments: [], statuses: [] });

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
          statuses: json.filterOptions.statuses || [],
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
        searchPlaceholder="Search Order ID, Company, Material, Part No..."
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
            description="One Material Request is created per Order from the Material Required stage."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Company / Customer</th>
                <th className="px-4 py-3">Order Date</th>
                <th className="px-4 py-3">Shortage Materials</th>
                <th className="px-4 py-3 text-right">Required</th>
                <th className="px-4 py-3 text-right">Available</th>
                <th className="px-4 py-3 text-right">Shortage</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleMRs.map((mr) => (
                <tr
                  key={mr.mrId}
                  className="hover:bg-slate-50 cursor-pointer"
                  onClick={() => navigateToMRDetail(mr.mrId)}
                >
                  <td className="px-4 py-3 font-medium text-slate-800">{mr.customerName || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {mr.requestDate ? formatDisplayDate(mr.requestDate) : '—'}
                  </td>
                  <td className="px-4 py-3 text-slate-600 max-w-xs truncate" title={mr.description}>
                    {mr.description || 'Material Shortage'}
                  </td>
                  <td className="px-4 py-3 text-right font-medium text-slate-700">{formatNumber(mr.requiredQty)}</td>
                  <td className="px-4 py-3 text-right font-medium text-slate-700">{formatNumber(mr.availableQty)}</td>
                  <td className="px-4 py-3 text-right font-bold text-rose-600">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200">
                      {formatNumber(mr.shortQty)}
                    </span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(mr.orderLifecycle || 'Material Required'))}>
                      {mr.orderLifecycle || mr.status || 'Material Required'}
                    </span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => navigateToMRDetail(mr.mrId)}
                        className="flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium transition-colors"
                        title="View material shortage details"
                      >
                        <Eye size={14} />
                        <span>View</span>
                      </button>
                    </div>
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
