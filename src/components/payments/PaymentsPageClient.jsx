'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  RefreshCw, DollarSign, TrendingUp, Clock, AlertCircle, CheckCircle2,
  FileText, Layers, Eye, CreditCard, PackageCheck, Truck, X, XCircle, MoreVertical
} from 'lucide-react';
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

// Top View Tabs
const TOP_TABS = ['Payment', 'Pending Payment'];

// Single master Order Lifecycle Status
const STATUS_TABS = ['Active Payments', 'All Payments (History)', ...LIFECYCLE_TABS];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

function deliveryBadgeClass(status) {
  if (status === 'Delivered') return 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400';
  if (status === 'In Progress') return 'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-400';
  return 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400';
}

function paymentStatusBadgeClass(status) {
  if (status === 'Paid' || status === 'Verified') return 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400';
  if (status === 'Partially Paid') return 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400';
  return 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-400';
}

export default function PaymentsPageClient() {
  const router = useRouter();
  const sessionUser = useSession();
  const { role, moduleAccess } = sessionUser;
  const user = { role, moduleAccess };

  const [topTab, setTopTab] = useState('Payment');
  const [payments, setPayments] = useState(null);
  const [pendingSummary, setPendingSummary] = useState(null);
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
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [], statuses: [], modes: [], orderStatuses: [] });

  // Record Payment Modal State
  const [showRecordPaymentModal, setShowRecordPaymentModal] = useState(false);
  const [selectedPendingRecord, setSelectedPendingRecord] = useState(null);
  const [recordForm, setRecordForm] = useState({
    newPaymentAmount: '',
    paymentDate: '',
    paymentMode: 'Bank Transfer',
    transactionReference: '',
    bank: '',
    remark: '',
    verifyImmediate: true,
  });
  const [recordLoading, setRecordLoading] = useState(false);
  const [recordError, setRecordError] = useState('');
  const [recordSuccess, setRecordSuccess] = useState('');

  // Cancel Payment Modal State
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [selectedPaymentToCancel, setSelectedPaymentToCancel] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [cancelSuccess, setCancelSuccess] = useState('');
  const [activeMenuPaymentId, setActiveMenuPaymentId] = useState(null);

  const openCancelModal = (paymentRecord) => {
    setSelectedPaymentToCancel(paymentRecord);
    setCancelReason('');
    setCancelError('');
    setCancelSuccess('');
    setCancelModalOpen(true);
    setActiveMenuPaymentId(null);
  };

  const handleConfirmCancelPayment = async (e) => {
    e.preventDefault();
    if (!selectedPaymentToCancel || !cancelReason.trim()) {
      setCancelError('Please enter a cancellation reason before confirming.');
      return;
    }

    setCancelLoading(true);
    setCancelError('');
    try {
      const res = await fetch(`/api/payments/${selectedPaymentToCancel.paymentId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to cancel payment');
      }

      setCancelSuccess(`Payment ${selectedPaymentToCancel.paymentId} cancelled successfully.`);
      setCancelModalOpen(false);
      setSelectedPaymentToCancel(null);
      setCancelReason('');
      loadPayments(page);
    } catch (err) {
      setCancelError(err.message);
    } finally {
      setCancelLoading(false);
    }
  };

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
        if (parsed.orderStatusFilter !== undefined) setOrderStatusFilter(parsed.orderStatusFilter);
        if (parsed.deliveryStatusFilter !== undefined) setDeliveryStatusFilter(parsed.deliveryStatusFilter);
        if (parsed.dateRange !== undefined) setDateRange(parsed.dateRange);
        if (parsed.dateFrom !== undefined) setDateFrom(parsed.dateFrom);
        if (parsed.dateTo !== undefined) setDateTo(parsed.dateTo);
        if (parsed.topTab !== undefined) setTopTab(parsed.topTab);
        if (parsed.activeTab !== undefined) setActiveTab(parsed.activeTab);
        if (parsed.page !== undefined) setPage(parsed.page);
      }
    } catch (_) {}
  }, []);

  const navigateToPaymentDetail = (paymentId) => {
    try {
      sessionStorage.setItem('O2D_STATE_payments', JSON.stringify({
        page,
        topTab,
        activeTab,
        search,
        customer,
        paymentStatusFilter,
        paymentModeFilter,
        orderStatusFilter,
        deliveryStatusFilter,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/payments/${paymentId}`);
  };

  const navigateToInvoiceDetail = (invoiceId) => {
    try {
      sessionStorage.setItem('O2D_STATE_payments', JSON.stringify({
        page,
        topTab,
        activeTab,
        search,
        customer,
        paymentStatusFilter,
        paymentModeFilter,
        orderStatusFilter,
        deliveryStatusFilter,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/invoices/${invoiceId}`);
  };

  const navigateToOrderDetail = (orderId) => {
    try {
      sessionStorage.setItem('O2D_STATE_payments', JSON.stringify({
        page,
        topTab,
        activeTab,
        search,
        customer,
        paymentStatusFilter,
        paymentModeFilter,
        orderStatusFilter,
        deliveryStatusFilter,
        dateRange,
        dateFrom,
        dateTo,
      }));
    } catch (_) {}
    router.push(`/orders/${orderId}`);
  };

  const seqRef = useRef(0);

  const loadPayments = useCallback(async (pageNum = 1) => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });

      if (topTab === 'Pending Payment') {
        params.set('status', 'pending');
        if (orderStatusFilter) params.set('orderStatus', orderStatusFilter);
        if (deliveryStatusFilter) params.set('deliveryStatus', deliveryStatusFilter);
      } else {
        if (activeTab === 'Paid Invoices' || activeTab === 'Active Payments') {
          params.set('status', 'paid-invoices');
          if (orderStatusFilter) params.set('orderStatus', orderStatusFilter);
          if (deliveryStatusFilter) params.set('deliveryStatus', deliveryStatusFilter);
        } else {
          params.set('status', 'all');
        }
      }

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

      if (json.summary) {
        setPendingSummary(json.summary);
      }

      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
          statuses: json.filterOptions.statuses || json.filterOptions.paymentStatuses || [],
          modes: json.filterOptions.modes || [],
          orderStatuses: json.filterOptions.orderStatuses || [],
        });
      }
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err.message);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [topTab, activeTab, debouncedSearch, customer, paymentStatusFilter, paymentModeFilter, orderStatusFilter, deliveryStatusFilter, dateRange, dateFrom, dateTo]);

  useEffect(() => {
    loadPayments(page);
  }, [loadPayments, page]);

  const handleTopTabChange = (tab) => {
    setTopTab(tab);
    setPage(1);
    setPaymentStatusFilter('');
    setOrderStatusFilter('');
    setDeliveryStatusFilter('');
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
    setPaymentStatusFilter('');
    setPaymentModeFilter('');
    setOrderStatusFilter('');
    setDeliveryStatusFilter('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const openRecordPaymentModal = (record) => {
    setSelectedPendingRecord(record);
    const todayISO = new Date().toISOString().slice(0, 10);
    // Prefill suggested payment amount with exact pending amount (rounded cleanly to max 2 decimals)
    const suggestedAmt = record.pendingAmount ? Math.round(Number(record.pendingAmount) * 100) / 100 : '';
    setRecordForm({
      newPaymentAmount: suggestedAmt,
      paymentDate: todayISO,
      paymentMode: 'Bank Transfer',
      transactionReference: '',
      bank: '',
      remark: '',
      verifyImmediate: true,
    });
    setRecordError('');
    setShowRecordPaymentModal(true);
  };

  const handleRecordPaymentSubmit = async (e) => {
    e.preventDefault();
    if (!selectedPendingRecord) return;
    const rawAmt = Number(recordForm.newPaymentAmount);
    if (!recordForm.newPaymentAmount || Number.isNaN(rawAmt) || rawAmt <= 0) {
      setRecordError('Please enter a valid payment amount greater than zero.');
      return;
    }

    const amount = Math.round(rawAmt * 100) / 100;
    const maxPending = Math.round(Number(selectedPendingRecord.pendingAmount || 0) * 100) / 100;

    if (amount > maxPending + 0.01) {
      setRecordError(`Payment amount (${formatCurrency(amount)}) cannot exceed current pending balance (${formatCurrency(maxPending)}).`);
      return;
    }

    setRecordLoading(true);
    setRecordError('');
    setRecordSuccess('');
    try {
      const res = await fetch('/api/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoiceId: selectedPendingRecord.invoiceId,
          paymentAmount: amount,
          paymentDate: recordForm.paymentDate,
          paymentMode: recordForm.paymentMode,
          transactionReference: recordForm.transactionReference,
          bank: recordForm.bank,
          remark: recordForm.remark,
          verify: recordForm.verifyImmediate,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to record payment');
      }

      setRecordSuccess(`Payment of ${formatCurrency(amount)} recorded successfully for Invoice ${selectedPendingRecord.invoiceNumber || selectedPendingRecord.invoiceId}.`);
      setShowRecordPaymentModal(false);
      setSelectedPendingRecord(null);
      loadPayments(page);
    } catch (err) {
      setRecordError(err.message);
    } finally {
      setRecordLoading(false);
    }
  };

  const visiblePayments = payments || [];
  const isPendingView = topTab === 'Pending Payment';

  // KPI Card values for Pending View
  const totalPendingInvoices = pendingSummary?.totalPendingInvoices ?? 0;
  const totalOutstandingAmount = pendingSummary?.totalOutstandingAmount ?? 0;
  const partiallyPaidCount = pendingSummary?.partiallyPaidCount ?? 0;
  const unpaidCount = pendingSummary?.unpaidCount ?? 0;

  return (
    <div className="space-y-6 pb-12">
      {/* Top View Selector Tabs */}
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
        <div className="flex items-center space-x-2">
          {TOP_TABS.map((tab) => {
            const active = topTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => handleTopTabChange(tab)}
                className={cn(
                  'rounded-lg px-4 py-2 text-xs font-semibold transition-all',
                  active
                    ? 'bg-blue-600 text-white shadow-sm dark:bg-blue-600'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                )}
              >
                {tab}
              </button>
            );
          })}
        </div>

        {recordSuccess && (
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-medium text-emerald-800 flex items-center gap-2 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-300">
            <span>{recordSuccess}</span>
            <button type="button" onClick={() => setRecordSuccess('')}><X size={14} /></button>
          </div>
        )}
      </div>

      {/* PENDING PAYMENT VIEW */}
      {isPendingView ? (
        <div className="space-y-6">
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Pending Invoices</p>
                <div className="rounded-lg bg-blue-50 p-2 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
                  <FileText size={18} />
                </div>
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100">{formatNumber(totalPendingInvoices)}</p>
              <p className="mt-1 text-[11px] text-slate-400">Invoices with balance &gt; ₹0</p>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm dark:border-amber-900/50 dark:bg-amber-950/30">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-amber-800 dark:text-amber-300">Total Outstanding Amount</p>
                <div className="rounded-lg bg-amber-100 p-2 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300">
                  <TrendingUp size={18} />
                </div>
              </div>
              <p className="mt-2 text-2xl font-bold text-amber-800 dark:text-amber-300">{formatCurrency(totalOutstandingAmount)}</p>
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400 font-medium">Cumulative unpaid balance</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Partially Paid Invoices</p>
                <div className="rounded-lg bg-amber-50 p-2 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400">
                  <Clock size={18} />
                </div>
              </div>
              <p className="mt-2 text-2xl font-bold text-amber-700 dark:text-amber-400">{formatNumber(partiallyPaidCount)}</p>
              <p className="mt-1 text-[11px] text-slate-400">Partial payment received</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Unpaid Invoices</p>
                <div className="rounded-lg bg-rose-50 p-2 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
                  <AlertCircle size={18} />
                </div>
              </div>
              <p className="mt-2 text-2xl font-bold text-rose-700 dark:text-rose-400">{formatNumber(unpaidCount)}</p>
              <p className="mt-1 text-[11px] text-rose-600 font-medium">Zero payment received</p>
            </div>
          </div>

          {/* Filter Bar */}
          <CommonFilterBar
            stageTitle="Pending Payment Invoices"
            search={search}
            onSearchChange={(val) => { setSearch(val); setPage(1); }}
            searchPlaceholder="Search Customer, Order ID, Invoice ID..."
            dateRange={dateRange}
            onDateRangeChange={handleDateRangeChange}
            dateFrom={dateFrom}
            onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
            dateTo={dateTo}
            onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
            dropdowns={[
              { key: 'customer', label: 'Company / Customer', value: customer, onChange: (val) => { setCustomer(val); setPage(1); }, options: filterOptions.customers },
              { key: 'paymentStatus', label: 'Payment Status', value: paymentStatusFilter, onChange: (val) => { setPaymentStatusFilter(val); setPage(1); }, options: ['Partially Paid', 'Unpaid'] },
              { key: 'orderStatus', label: 'Order Status', value: orderStatusFilter, onChange: (val) => { setOrderStatusFilter(val); setPage(1); }, options: filterOptions.orderStatuses },
              { key: 'deliveryStatus', label: 'Delivery Status', value: deliveryStatusFilter, onChange: (val) => { setDeliveryStatusFilter(val); setPage(1); }, options: ['Delivered', 'In Progress', 'Pending'] },
            ]}
            onClearFilters={handleClearFilters}
            onApplyFilters={() => loadPayments(1)}
            onRefresh={() => loadPayments(page)}
            loading={loading}
          />

          {/* Table / Error / Loading */}
          {error ? (
            <ErrorState message={error} onRetry={() => loadPayments(page)} />
          ) : loading ? (
            <div className="table-shell">
              <TableSkeleton rows={8} cols={11} />
            </div>
          ) : visiblePayments.length === 0 ? (
            <div className="table-shell">
              <EmptyState
                title="No Pending Payments"
                description="There are currently no invoices with an outstanding payment balance matching your criteria."
              />
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
                    <tr>
                      <th className="px-4 py-3">Customer Name</th>
                      <th className="px-4 py-3">Invoice Number</th>
                      <th className="px-4 py-3">Invoice Date</th>
                      <th className="px-4 py-3 text-left">Invoice Amount</th>
                      <th className="px-4 py-3 text-left">Amount Received</th>
                      <th className="px-4 py-3 text-left">Pending Amount</th>
                      <th className="px-4 py-3">Payment Status</th>
                      <th className="px-4 py-3">Order Status</th>
                      <th className="px-4 py-3">Delivery Status</th>
                      <th className="px-4 py-3">Last Payment Date</th>
                      <th className="px-4 py-3 text-left">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-slate-800 dark:text-slate-300">
                    {visiblePayments.map((row) => {
                      const pct = row.invoiceAmount > 0 ? Math.min(100, Math.round((row.amountReceived / row.invoiceAmount) * 100)) : 0;
                      return (
                        <tr key={row.invoiceId} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                          <td className="px-4 py-3 font-semibold text-slate-900 dark:text-slate-100 max-w-[160px] truncate" title={row.customerName}>
                            {row.customerName || '—'}
                          </td>
                          <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {row.invoiceNumber || row.invoiceId}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                            {formatDisplayDate(row.invoiceDate) || '—'}
                          </td>
                          <td className="px-4 py-3 text-left font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {formatCurrency(row.invoiceAmount)}
                          </td>
                          <td className="px-4 py-3 text-left font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {formatCurrency(row.amountReceived)}
                          </td>
                          <td className="px-4 py-3 text-left font-bold text-rose-700 dark:text-rose-400 whitespace-nowrap bg-rose-50/20 dark:bg-rose-950/20">
                            {formatCurrency(row.pendingAmount)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', paymentStatusBadgeClass(row.paymentStatus))}>
                              {row.paymentStatus}
                            </span>
                            {row.paymentStatus === 'Partially Paid' && (
                              <div className="mt-1.5 w-28">
                                <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono mb-0.5">
                                  <span>Rec'd</span>
                                  <span>{pct}%</span>
                                </div>
                                <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                  <div
                                    className="h-full bg-emerald-500 transition-all duration-300"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(row.orderStatus))}>
                              {row.orderStatus}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', deliveryBadgeClass(row.deliveryStatus))}>
                              {row.deliveryStatus}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                            {formatDisplayDate(row.lastPaymentDate) || '—'}
                          </td>
                          <td className="px-4 py-3 text-left whitespace-nowrap">
                            <div className="flex items-center justify-start gap-1.5">
                              <button
                                type="button"
                                onClick={() => navigateToInvoiceDetail(row.invoiceId)}
                                className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 transition-colors cursor-pointer"
                                title="View Invoice Details"
                              >
                                <Eye size={15} />
                              </button>
                              {moduleCanAct('verifyPayment', user) && (
                                <button
                                  type="button"
                                  onClick={() => openRecordPaymentModal(row)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm hover:bg-cyan-700 transition-colors cursor-pointer"
                                  title="Record Additional Payment"
                                >
                                  <CreditCard size={13} /> Record Payment
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {pagination && pagination.totalPages > 1 && (
                <div className="border-t border-slate-200 px-4 py-3 dark:border-slate-800">
                  <Pagination
                    currentPage={pagination.page}
                    totalPages={pagination.totalPages}
                    totalRecords={pagination.total}
                    limit={pagination.limit}
                    onPageChange={(p) => setPage(p)}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* PAYMENT TAB VIEW (Paid Invoices & Payment Transactions) */
        <div className="space-y-4">
          {/* Sub-tab Switcher for Payment Tab */}
          <div className="flex items-center space-x-2 border-b border-slate-200 dark:border-slate-800 pb-2">
            <button
              type="button"
              onClick={() => { setActiveTab('Paid Invoices'); setPage(1); }}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                activeTab === 'Paid Invoices' || activeTab === 'Active Payments'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
              )}
            >
              Paid Invoices (Cleared)
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('All Payments (History)'); setPage(1); }}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                activeTab === 'All Payments (History)'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
              )}
            >
              Payment Transactions History
            </button>
          </div>

          <CommonFilterBar
            stageTitle={activeTab === 'All Payments (History)' ? 'Payment Transactions History' : 'Paid Invoices'}
            search={search}
            onSearchChange={(val) => { setSearch(val); setPage(1); }}
            searchPlaceholder="Search Customer, Invoice ID, Payment ID..."
            dateRange={dateRange}
            onDateRangeChange={handleDateRangeChange}
            dateFrom={dateFrom}
            onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
            dateTo={dateTo}
            onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
            dropdowns={[
              { key: 'customer', label: 'Company / Customer', value: customer, onChange: (val) => { setCustomer(val); setPage(1); }, options: filterOptions.customers },
              ...(activeTab === 'All Payments (History)' ? [
                { key: 'paymentStatus', label: 'Payment Status', value: paymentStatusFilter, onChange: (val) => { setPaymentStatusFilter(val); setPage(1); }, options: filterOptions.statuses },
                { key: 'paymentMode', label: 'Payment Mode', value: paymentModeFilter, onChange: (val) => { setPaymentModeFilter(val); setPage(1); }, options: filterOptions.modes },
              ] : [
                { key: 'orderStatus', label: 'Order Status', value: orderStatusFilter, onChange: (val) => { setOrderStatusFilter(val); setPage(1); }, options: filterOptions.orderStatuses },
                { key: 'deliveryStatus', label: 'Delivery Status', value: deliveryStatusFilter, onChange: (val) => { setDeliveryStatusFilter(val); setPage(1); }, options: ['Delivered', 'In Progress', 'Pending'] },
              ]),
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
                title={activeTab === 'All Payments (History)' ? 'No Payment Transactions' : 'No Paid Invoices'}
                description={activeTab === 'All Payments (History)' ? 'No payment records match your current filter criteria.' : 'Invoices automatically move here once they are fully paid.'}
              />
            </div>
          ) : activeTab === 'All Payments (History)' ? (
            /* PAYMENT TRANSACTIONS TABLE */
            <div className="table-shell">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Payment Date</th>
                    <th className="px-4 py-3 text-left">Invoice Amount</th>
                    <th className="px-4 py-3 text-left">Payment Amount</th>
                    <th className="px-4 py-3">Mode</th>
                    <th className="px-4 py-3 text-left">Rest Amount</th>
                    <th className="px-4 py-3">Order Status</th>
                    <th className="px-4 py-3 text-left">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {visiblePayments.map((p) => {
                    const fin = p.financialSummary || { status: 'UNPAID', outstandingAmount: p.invoiceAmount || 0, label: 'Unpaid' };
                    const invAmt = p.invoiceAmount || fin.totalAmount || fin.totalInvoiceAmount || fin.totalOrderAmount || 0;
                    const isCancelled = String(p.paymentStatus || '').toLowerCase() === 'cancelled' || String(p.paymentStatus || '').toLowerCase() === 'rejected';
                    const restAmount = fin.status === 'PAID'
                      ? 0
                      : (fin.outstandingAmount !== undefined
                        ? fin.outstandingAmount
                        : Math.max((invAmt || 0) - (p.paymentAmount || 0), 0));

                    return (
                      <tr key={p.paymentId} className="hover:bg-slate-50 cursor-pointer" onClick={() => navigateToPaymentDetail(p.paymentId)}>
                        <td className="px-4 py-3 text-slate-700 font-medium">{p.customerName || p.customerId || '—'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                          {p.paymentDate ? formatDisplayDate(p.paymentDate) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-left font-mono font-semibold text-slate-900">
                          {formatCurrency(invAmt)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-left font-mono font-semibold text-emerald-700">
                          {isCancelled ? (
                            <span className="line-through text-slate-400" title="Cancelled Payment">
                              {formatCurrency(p.paymentAmount)}
                            </span>
                          ) : (
                            formatCurrency(p.paymentAmount)
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{p.paymentMode || '—'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-left">
                          {isCancelled ? (
                            <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200">
                              <span>{formatCurrency(restAmount)} Pending</span>
                              <span className="text-[10px] bg-rose-100 text-rose-800 px-1 py-0.2 rounded font-bold">Cancelled</span>
                            </span>
                          ) : restAmount <= 0.01 || fin.status === 'PAID' ? (
                            <span className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200">
                              Payment Clear
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200">
                              <span>{formatCurrency(restAmount)} Pending</span>
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {p.orderLifecycle ? (
                            <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(p.orderLifecycle))}>
                              {p.orderLifecycle}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-left" onClick={(e) => e.stopPropagation()}>
                          <div className="relative inline-block text-left">
                            <button
                              type="button"
                              onClick={() => setActiveMenuPaymentId(activeMenuPaymentId === p.paymentId ? null : p.paymentId)}
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 cursor-pointer"
                              title="Actions"
                            >
                              <MoreVertical size={16} />
                            </button>

                            {activeMenuPaymentId === p.paymentId && (
                              <div className="absolute right-0 z-30 mt-1 w-36 origin-top-right rounded-lg bg-white p-1 shadow-lg ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700 space-y-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveMenuPaymentId(null);
                                    navigateToPaymentDetail(p.paymentId);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                                >
                                  <Eye size={14} /> View Payment
                                </button>
                                {!isCancelled && moduleCanAct('verifyPayment', user) && (
                                  <button
                                    type="button"
                                    onClick={() => openCancelModal(p)}
                                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50 cursor-pointer"
                                  >
                                    <X size={14} /> Cancel Payment
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {pagination && pagination.totalPages > 1 && (
                <div className="border-t border-slate-200 px-4 py-3">
                  <Pagination
                    currentPage={pagination.page}
                    totalPages={pagination.totalPages}
                    totalRecords={pagination.total}
                    limit={pagination.limit}
                    onPageChange={(p) => setPage(p)}
                  />
                </div>
              )}
            </div>
          ) : (
            /* PAID INVOICES TABLE (Fully Cleared Invoices) */
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
                    <tr>
                      <th className="px-4 py-3">Customer Name</th>
                      <th className="px-4 py-3">Invoice Number</th>
                      <th className="px-4 py-3">Invoice Date</th>
                      <th className="px-4 py-3 text-left">Invoice Amount</th>
                      <th className="px-4 py-3 text-left">Amount Received</th>
                      <th className="px-4 py-3 text-left">Pending Amount</th>
                      <th className="px-4 py-3">Payment Status</th>
                      <th className="px-4 py-3">Order Status</th>
                      <th className="px-4 py-3">Delivery Status</th>
                      <th className="px-4 py-3">Last Payment Date</th>
                      <th className="px-4 py-3 text-left">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-slate-800 dark:text-slate-300">
                    {visiblePayments.map((row) => (
                      <tr key={row.invoiceId} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                        <td className="px-4 py-3 font-semibold text-slate-900 dark:text-slate-100 max-w-[160px] truncate" title={row.customerName}>
                          {row.customerName || '—'}
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {row.invoiceNumber || row.invoiceId}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                          {formatDisplayDate(row.invoiceDate) || '—'}
                        </td>
                        <td className="px-4 py-3 text-left font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {formatCurrency(row.invoiceAmount)}
                        </td>
                        <td className="px-4 py-3 text-left font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {formatCurrency(row.amountReceived)}
                        </td>
                        <td className="px-4 py-3 text-left font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          ₹0.00
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400">
                            Paid (Payment Clear)
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(row.orderStatus))}>
                            {row.orderStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', deliveryBadgeClass(row.deliveryStatus))}>
                            {row.deliveryStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                          {formatDisplayDate(row.lastPaymentDate) || '—'}
                        </td>
                        <td className="px-4 py-3 text-left whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => navigateToInvoiceDetail(row.invoiceId)}
                            className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 transition-colors cursor-pointer"
                            title="View Invoice Details"
                          >
                            <Eye size={15} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {pagination && pagination.totalPages > 1 && (
                <div className="border-t border-slate-200 px-4 py-3 dark:border-slate-800">
                  <Pagination
                    currentPage={pagination.page}
                    totalPages={pagination.totalPages}
                    totalRecords={pagination.total}
                    limit={pagination.limit}
                    onPageChange={(p) => setPage(p)}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODAL: Record Additional Payment */}
      {showRecordPaymentModal && selectedPendingRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Record Payment</h3>
              <button type="button" onClick={() => setShowRecordPaymentModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
            </div>

            {recordError && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-300">
                {recordError}
              </div>
            )}

            <form onSubmit={handleRecordPaymentSubmit} className="space-y-4 text-xs">
              {/* Payment Summary Box */}
              <div className="rounded-xl border border-amber-200/80 bg-gradient-to-br from-amber-50/90 via-amber-50/50 to-orange-50/30 p-3.5 space-y-2.5 dark:border-amber-900/50 dark:from-slate-800 dark:via-slate-800 dark:to-slate-800/90 shadow-2xs">
                <div className="flex items-center justify-between border-b border-amber-200/60 dark:border-slate-700 pb-2">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-slate-100 text-xs">
                      {selectedPendingRecord.customerName}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      Invoice: <b className="text-indigo-700 dark:text-indigo-400 font-mono">{selectedPendingRecord.invoiceNumber || selectedPendingRecord.invoiceId}</b>
                    </p>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-amber-100 dark:bg-amber-950/80 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300 ring-1 ring-amber-300 dark:ring-amber-800">
                    Unpaid
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs pt-0.5">
                  <div className="rounded-lg bg-white/80 dark:bg-slate-900/80 p-2 border border-slate-200/60 dark:border-slate-700/60">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400 block mb-0.5">Total Invoice</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100 text-xs">{formatCurrency(selectedPendingRecord.invoiceAmount)}</span>
                  </div>

                  <div className="rounded-lg bg-emerald-50/80 dark:bg-emerald-950/40 p-2 border border-emerald-200/60 dark:border-emerald-800/60">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-emerald-700 dark:text-emerald-400 block mb-0.5">Total Received</span>
                    <span className="font-mono font-bold text-emerald-800 dark:text-emerald-300 text-xs">{formatCurrency(selectedPendingRecord.amountReceived)}</span>
                  </div>

                  <div className="rounded-lg bg-rose-50 dark:bg-rose-950/60 p-2 border border-rose-200 dark:border-rose-800/80 ring-2 ring-rose-400/50 dark:ring-rose-600/50 shadow-2xs">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-rose-700 dark:text-rose-300 block mb-0.5">
                      Pending Balance
                    </span>
                    <span className="font-mono font-extrabold text-rose-700 dark:text-rose-200 text-xs block">
                      {formatCurrency(selectedPendingRecord.pendingAmount)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Payment Amount Input */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300">
                    New Payment Amount (₹) *
                  </label>
                  {recordForm.newPaymentAmount && !Number.isNaN(Number(recordForm.newPaymentAmount)) && Number(recordForm.newPaymentAmount) > 0 && (
                    <span className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400">
                      = {formatCurrency(Number(recordForm.newPaymentAmount))}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <span className="absolute left-3 top-2 font-bold text-slate-400 select-none">₹</span>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    max={Math.round((selectedPendingRecord.pendingAmount + 0.01) * 100) / 100}
                    required
                    placeholder={`Max ${Math.round(selectedPendingRecord.pendingAmount * 100) / 100}`}
                    value={recordForm.newPaymentAmount}
                    onChange={(e) => setRecordForm((prev) => ({ ...prev, newPaymentAmount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 pl-7 pr-3 py-1.5 text-xs font-mono font-bold text-slate-900 bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 focus:outline-none"
                  />
                </div>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between">
                  <span>Prefilled with pending balance. Edit for partial payment.</span>
                  <button
                    type="button"
                    onClick={() => setRecordForm((prev) => ({ ...prev, newPaymentAmount: Math.round(Number(selectedPendingRecord.pendingAmount) * 100) / 100 }))}
                    className="text-indigo-600 dark:text-indigo-400 hover:underline font-semibold cursor-pointer"
                  >
                    Reset Full ({formatCurrency(selectedPendingRecord.pendingAmount)})
                  </button>
                </p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Payment Date</label>
                <input
                  type="date"
                  value={recordForm.paymentDate}
                  onChange={(e) => setRecordForm((prev) => ({ ...prev, paymentDate: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Payment Mode</label>
                <select
                  value={recordForm.paymentMode}
                  onChange={(e) => setRecordForm((prev) => ({ ...prev, paymentMode: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                >
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cheque">Cheque</option>
                  <option value="UPI">UPI</option>
                  <option value="Cash">Cash</option>
                  <option value="Online">Online</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transaction Reference / Cheque No</label>
                <input
                  type="text"
                  placeholder="e.g. TXN98765432"
                  value={recordForm.transactionReference}
                  onChange={(e) => setRecordForm((prev) => ({ ...prev, transactionReference: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Bank Name</label>
                <input
                  type="text"
                  placeholder="e.g. HDFC Bank"
                  value={recordForm.bank}
                  onChange={(e) => setRecordForm((prev) => ({ ...prev, bank: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="verifyImmediate"
                  checked={recordForm.verifyImmediate}
                  onChange={(e) => setRecordForm((prev) => ({ ...prev, verifyImmediate: e.target.checked }))}
                  className="rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
                />
                <label htmlFor="verifyImmediate" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Verify & Clear Payment Immediately
                </label>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Remark</label>
                <input
                  type="text"
                  placeholder="Optional payment remark"
                  value={recordForm.remark}
                  onChange={(e) => setRecordForm((prev) => ({ ...prev, remark: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowRecordPaymentModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={recordLoading}
                  className="rounded-lg bg-cyan-600 px-4 py-1.5 font-semibold text-white hover:bg-cyan-700 disabled:opacity-50 cursor-pointer"
                >
                  {recordLoading ? 'Recording...' : 'Record Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Cancel Payment */}
      {cancelModalOpen && selectedPaymentToCancel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4" onClick={() => setCancelModalOpen(false)}>
          <div className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                Cancel Payment
              </h3>
              <button type="button" onClick={() => setCancelModalOpen(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"><X size={18} /></button>
            </div>

            {cancelError && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-300">
                {cancelError}
              </div>
            )}

            <div className="rounded-xl border border-rose-200/80 bg-rose-50/50 p-3.5 space-y-2 dark:border-rose-900/50 dark:bg-rose-950/30 text-xs">
              <p className="font-bold text-slate-900 dark:text-slate-100 text-sm">{selectedPaymentToCancel.customerName}</p>
              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-rose-200/60 dark:border-slate-700 text-slate-600 dark:text-slate-400 text-[11px]">
                <div>
                  <span className="block text-slate-500">Invoice No:</span>
                  <span className="font-mono font-bold text-indigo-700 dark:text-indigo-400">{selectedPaymentToCancel.invoiceNumber || selectedPaymentToCancel.invoiceId || '—'}</span>
                </div>
                <div>
                  <span className="block text-slate-500">Payment Amount:</span>
                  <span className="font-mono font-bold text-rose-700 dark:text-rose-300">{formatCurrency(selectedPaymentToCancel.paymentAmount)}</span>
                </div>
                <div>
                  <span className="block text-slate-500">Payment Date:</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">{selectedPaymentToCancel.paymentDate ? formatDisplayDate(selectedPaymentToCancel.paymentDate) : '—'}</span>
                </div>
                <div>
                  <span className="block text-slate-500">Payment Mode:</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">{selectedPaymentToCancel.paymentMode || '—'}</span>
                </div>
                {selectedPaymentToCancel.transactionReference && (
                  <div className="col-span-2">
                    <span className="block text-slate-500">Transaction Reference:</span>
                    <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{selectedPaymentToCancel.transactionReference}</span>
                  </div>
                )}
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-amber-50 dark:bg-amber-950/40 p-2.5 rounded-lg border border-amber-200 dark:border-amber-800">
              Are you sure you want to cancel this payment? The payment amount will be excluded from the invoice's received amount and the outstanding balance will be recalculated.
            </p>

            <form onSubmit={handleConfirmCancelPayment} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Cancellation Reason <span className="text-rose-600">*</span>
                </label>
                <textarea
                  required
                  rows={2}
                  placeholder="Enter reason for cancelling this payment (e.g. Incorrect entry, cheque bounced, payment reversed...)"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2 text-xs font-medium text-slate-900 bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCancelModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Go Back
                </button>
                <button
                  type="submit"
                  disabled={cancelLoading || !cancelReason.trim()}
                  className="rounded-lg bg-rose-600 px-4 py-1.5 font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                >
                  {cancelLoading ? 'Cancelling...' : 'Confirm Cancellation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
