'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw, DollarSign, Plus, Trash2, Loader2 } from 'lucide-react';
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
const STATUS_TABS = ['Active Invoices', 'Processing', 'Material Required', 'Invoice', 'Payment', 'Dispatch', 'Delivery', 'Delivered', 'Cancelled', 'Closed', 'All Invoices (History)'];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

function calcItemAmounts(qty, unitPrice, discount, gstRate) {
  const basicAmount = (qty || 0) * (unitPrice || 0) - (discount || 0);
  const gstAmount = basicAmount * ((gstRate || 0) / 100);
  const totalAmount = basicAmount + gstAmount;
  return { basicAmount, gstAmount, totalAmount };
}

const EMPTY_ITEM = { partNo: '', description: '', hsnCode: '', uom: '', quantity: '', unitPrice: '', discount: '', gstRate: '', source: 'Manual' };

export default function InvoicesPageClient() {
  const router = useRouter();
  const { role } = useSession();
  const [invoices, setInvoices] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('Active Invoices');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);

  // Filter states
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [customer, setCustomer] = useState('');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [], statuses: [] });

  // Restore filter state from sessionStorage on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('O2D_STATE_invoices');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.search !== undefined) setSearch(parsed.search);
        if (parsed.customer !== undefined) setCustomer(parsed.customer);
        if (parsed.invoiceStatusFilter !== undefined) setInvoiceStatusFilter(parsed.invoiceStatusFilter);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.activeTab !== undefined) setActiveTab(parsed.activeTab);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
  }, []);

  const navigateToInvoiceDetail = (invoiceId) => {
    try {
      sessionStorage.setItem('O2D_STATE_invoices', JSON.stringify({
        page,
        activeTab,
        search,
        customer,
        invoiceStatusFilter,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/invoices/${invoiceId}`);
  };

  const seqRef = useRef(0);

  const loadInvoices = useCallback(async (pageNum = 1) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });
      params.set('status', activeTab === 'Active Invoices' ? 'active' : 'all');
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (customer) params.set('customer', customer);
      if (invoiceStatusFilter) params.set('invoiceStatus', invoiceStatusFilter);
      if (dateRange) params.set('dateRange', dateRange);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);

      const res = await fetch(`/api/invoices?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load invoices');
      if (seq !== seqRef.current) return;
      setInvoices(json.data || []);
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
  }, [activeTab, debouncedSearch, customer, invoiceStatusFilter, dateRange, dateFrom, dateTo]);

  useEffect(() => {
    loadInvoices(page);
  }, [loadInvoices, page]);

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
    setInvoiceStatusFilter('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const visibleInvoices = invoices?.filter((inv) => {
    if (activeTab === 'Active Invoices') {
      return inv.orderLifecycle === 'Invoice';
    }
    if (activeTab === 'All Invoices (History)' || activeTab === 'All' || activeTab === 'All Invoices') {
      return true;
    }
    return inv.orderLifecycle === activeTab;
  }) || [];

  const stageCounts = invoices ? {
    'Active Invoices': invoices.filter(inv => inv.orderLifecycle === 'Invoice').length,
    'All Invoices (History)': invoices.length,
    'All Invoices': invoices.length,
    'Processing': invoices.filter(inv => inv.orderLifecycle === 'Processing').length,
    'Material Required': invoices.filter(inv => inv.orderLifecycle === 'Material Required').length,
    'Material Available': invoices.filter(inv => inv.orderLifecycle === 'Material Available').length,
    'Invoice': invoices.filter(inv => inv.orderLifecycle === 'Invoice').length,
    'Payment': invoices.filter(inv => inv.orderLifecycle === 'Payment').length,
    'Dispatch': invoices.filter(inv => inv.orderLifecycle === 'Dispatch').length,
    'Delivery': invoices.filter(inv => inv.orderLifecycle === 'Delivery').length,
    'Delivered': invoices.filter(inv => inv.orderLifecycle === 'Delivered').length,
    'Cancelled': invoices.filter(inv => inv.orderLifecycle === 'Cancelled').length,
    'Closed': invoices.filter(inv => inv.orderLifecycle === 'Closed').length,
  } : null;

  return (
    <div className="space-y-4">
      {/* Top Stage Navigation Cards / Tabs with Live Counts */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs space-y-2">
        <div className="flex items-center justify-between px-1">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Invoice Stage Overview
          </span>
          {stageCounts && (
            <span className="text-xs font-medium text-slate-500">
              Total Invoices: <strong className="text-slate-900 font-bold">{formatNumber(stageCounts['All Invoices'] || 0)}</strong>
            </span>
          )}
        </div>

        <nav className="-mb-px flex space-x-2 overflow-x-auto pb-1.5 pt-1 scrollbar-none" aria-label="Invoice Stages">
          {STATUS_TABS.map((tab) => {
            const active = activeTab === tab;
            const count = stageCounts ? (stageCounts[tab] ?? 0) : null;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setActiveTab(tab);
                  setPage(1);
                }}
                className={cn(
                  'flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition-all duration-150 cursor-pointer border',
                  active
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:border-slate-300'
                )}
              >
                <span>{tab}</span>
                {count !== null && (
                  <span
                    className={cn(
                      'inline-flex items-center justify-center rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ring-inset',
                      active
                        ? 'bg-white text-blue-600 ring-white/20'
                        : 'bg-white text-slate-700 ring-slate-200'
                    )}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <CommonFilterBar
        stageTitle="Active Invoices Stage"
        search={search}
        onSearchChange={(val) => { setSearch(val); setPage(1); }}
        searchPlaceholder="Search Invoice Number, Order ID, Company, Customer..."
        dateRange={dateRange}
        onDateRangeChange={handleDateRangeChange}
        dateFrom={dateFrom}
        onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
        dateTo={dateTo}
        onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
        dropdowns={[
          { key: 'customer', label: 'Company / Customer', value: customer, onChange: (val) => { setCustomer(val); setPage(1); }, options: filterOptions.customers },
          { key: 'invoiceStatus', label: 'Invoice Status', value: invoiceStatusFilter, onChange: (val) => { setInvoiceStatusFilter(val); setPage(1); }, options: filterOptions.statuses },
        ]}
        onClearFilters={handleClearFilters}
        onApplyFilters={() => loadInvoices(1)}
        onRefresh={() => loadInvoices(page)}
        loading={loading}
      />

      {error ? (
        <ErrorState message={error} onRetry={loadInvoices} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={7} />
        </div>
      ) : visibleInvoices.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title="No invoices found"
            description="Invoices are created from Orders when all items are Ready for billing."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Invoice Date</th>
                <th className="px-4 py-3 text-right">Basic Amount</th>
                <th className="px-4 py-3 text-right">GST Amount</th>
                <th className="px-4 py-3 text-right">Total Amount</th>
                <th className="px-4 py-3">Order Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleInvoices.map((inv) => (
                <tr key={inv.invoiceId} className="hover:bg-slate-50 cursor-pointer" onClick={() => navigateToInvoiceDetail(inv.invoiceId)}>
                  <td className="px-4 py-3 text-slate-700">{inv.customerName || inv.customerId || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {inv.invoiceDate ? formatDisplayDate(inv.invoiceDate) : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatCurrency(inv.basicAmount)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatCurrency(inv.gstAmount)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-800">{formatCurrency(inv.totalInvoiceAmount)}</td>
                  <td className="px-4 py-3">
                    {inv.orderLifecycle ? (
                      <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(inv.orderLifecycle))}>
                        {inv.orderLifecycle}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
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
