'use client';

import Accounts from '@/components/accounts/Accounts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw, DollarSign, Plus, Trash2, Loader2, FileText, Calendar, CreditCard, Eye, User, Layers, ExternalLink, ChevronRight, CheckCircle2, Clock, AlertCircle } from 'lucide-react';
import KpiCard from '@/components/dashboard/KpiCard';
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

// Master tabs for Invoices module
const STATUS_TABS = ['Active Invoices', 'All Invoices (History)'];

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
  } : null;

  return (
    <div className="space-y-4">
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <KpiCard label="Total Invoices" value={invoices ? invoices.length : 0} icon={FileText} color="blue" />
        <KpiCard label="Paid" value={invoices ? invoices.filter(inv => inv.paymentStatus === 'Paid' || inv.orderLifecycle === 'Paid').length : 0} icon={CheckCircle2} color="emerald" />
        <KpiCard label="Pending" value={invoices ? invoices.filter(inv => inv.paymentStatus !== 'Paid').length : 0} icon={Clock} color="amber" />
        <KpiCard label="Overdue" value={invoices ? invoices.filter(inv => inv.overdue || inv.invoiceStatus === 'Overdue').length : 0} icon={AlertCircle} color="rose" />
        <KpiCard label="Total Invoice Amount" value={formatCurrency(invoices ? invoices.reduce((s, inv) => s + (inv.totalInvoiceAmount || 0), 0) : 0)} icon={DollarSign} color="violet" />
      </div>

      <Accounts queue/>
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
        <div className="space-y-3">
          {visibleInvoices.map((inv) => {
            const isPaid = inv.paymentStatus === 'Paid' || inv.orderLifecycle === 'Paid';
            const isOverdue = inv.overdue || inv.invoiceStatus === 'Overdue';
            return (
              <div key={inv.invoiceId} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs hover:shadow-md transition-all duration-150 space-y-3 dark:border-slate-800 dark:bg-slate-900">
                {/* Row 1 */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-slate-800 dark:text-blue-400">
                      <FileText size={20} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          onClick={() => navigateToInvoiceDetail(inv.invoiceId)}
                          className="font-mono font-bold text-slate-900 dark:text-slate-100 text-sm hover:text-blue-600 underline cursor-pointer"
                        >
                          {inv.invoiceNumber || inv.invoiceId}
                        </button>
                        <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
                          inv.invoiceStatus === 'Approved' || inv.orderLifecycle === 'Invoice' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800' : 'bg-blue-50 text-blue-700 ring-blue-200'
                        )}>
                          {inv.invoiceStatus || inv.orderLifecycle || 'Approved'}
                        </span>
                        <span className="text-xs text-slate-500">
                          Customer: <strong className="text-slate-800 dark:text-slate-200">{inv.customerName || inv.customerId || '—'}</strong>
                        </span>
                        <span className="text-xs text-slate-500">
                          Order: <strong className="font-mono text-slate-800 dark:text-slate-200">{inv.orderId || '—'}</strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                    <div className="text-left sm:text-right">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Amount</p>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{formatCurrency(inv.totalInvoiceAmount)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset',
                        isPaid ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-700 ring-amber-200'
                      )}>
                        Payment Status: {isPaid ? 'Paid' : 'Pending'}
                      </span>
                      <button
                        onClick={() => navigateToInvoiceDetail(inv.invoiceId)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-2 text-xs font-semibold text-white shadow-xs transition-colors cursor-pointer"
                      >
                        <Eye size={14} /> View Details
                      </button>
                    </div>
                  </div>
                </div>

                {/* Row 2: Details grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs text-slate-600 dark:text-slate-300">
                  <div className="flex items-center gap-2">
                    <Calendar size={14} className="text-slate-400 shrink-0" />
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide">Invoice Date</p>
                      <p className="font-medium text-slate-800 dark:text-slate-200">{inv.invoiceDate ? formatDisplayDate(inv.invoiceDate) : '—'}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Calendar size={14} className="text-slate-400 shrink-0" />
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide">Due Date</p>
                      <p className="font-medium text-slate-800 dark:text-slate-200">{inv.dueDate ? formatDisplayDate(inv.dueDate) : '—'}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <CreditCard size={14} className="text-slate-400 shrink-0" />
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide">Payment Terms</p>
                      <p className="font-medium text-slate-800 dark:text-slate-200">{inv.paymentTerms || '100% Against PI'}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <FileText size={14} className="text-slate-400 shrink-0" />
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase tracking-wide">Type</p>
                      <p className="font-medium text-slate-800 dark:text-slate-200">{inv.type || 'Sales Invoice'}</p>
                    </div>
                  </div>
                </div>

                {/* Basic & GST amounts */}
                <div className="flex items-center gap-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                  <span>Basic Amount: <strong className="text-slate-800 dark:text-slate-200">{formatCurrency(inv.basicAmount)}</strong></span>
                  <span>GST Amount: <strong className="text-slate-800 dark:text-slate-200">{formatCurrency(inv.gstAmount)}</strong></span>
                </div>
              </div>
            );
          })}
          {pagination && pagination.totalPages > 1 && (
            <div className="border-t border-slate-200 px-4 py-3 bg-white rounded-xl shadow-xs">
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
