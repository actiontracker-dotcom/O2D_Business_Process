'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RefreshCw, Eye, PackageCheck, XCircle, FileText, CheckCircle2,
  Calendar, Building2, User, Search, Filter, X, ArrowRight,
  TrendingUp, Layers, HelpCircle
} from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import Pagination from '@/components/tables/Pagination';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import TrackerTimeline from './TrackerTimeline';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { computePresetDates } from '@/lib/utils/datePresets';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS = ['All Archive', 'Delivered', 'Cancelled'];

const STATUS_BADGE = {
  Delivered: 'bg-emerald-100 text-emerald-800 ring-emerald-300',
  Closed: 'bg-slate-100 text-slate-700 ring-slate-300',
  Cancelled: 'bg-rose-50 text-rose-700 ring-rose-200',
};

function statusBadgeClass(status) {
  return STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

async function fetchOrderDetail(orderId) {
  const res = await fetch(`/api/orders/${orderId}`);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || 'Failed to load order details');
  return json.data;
}

async function fetchOrderTimeline(orderId) {
  const res = await fetch(`/api/orders/${orderId}/timeline`);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || 'Failed to load timeline');
  return json.data;
}

export default function AllOrdersPageClient() {
  const [orders, setOrders] = useState(null);
  const [archiveSummary, setArchiveSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All Archive');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);

  // Filter states
  const [search, setSearch] = useState('');
  const [customer, setCustomer] = useState('');
  const [division, setDivision] = useState('');
  const [finalStatus, setFinalStatus] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [], divisions: [] });

  // Detail Modal state
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [orderDetail, setOrderDetail] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);

  const filtersRef = useRef({ search, customer, division, finalStatus, dateRange, dateFrom, dateTo });
  filtersRef.current = { search, customer, division, finalStatus, dateRange, dateFrom, dateTo };

  const loadArchiveOrders = useCallback(async (pageNum = 1, tab = activeTab) => {
    setLoading(true);
    setError(null);
    try {
      const { search: fSearch, customer: fCustomer, division: fDivision, finalStatus: fFinalStatus, dateRange: fDateRange, dateFrom: fDateFrom, dateTo: fDateTo } = filtersRef.current;
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });

      // Archive status mode
      params.set('status', 'archive');

      if (tab === 'Delivered') {
        params.set('orderStatus', 'Delivered');
      } else if (tab === 'Cancelled') {
        params.set('orderStatus', 'Cancelled');
      } else if (fFinalStatus) {
        params.set('orderStatus', fFinalStatus);
      }

      if (fSearch) params.set('search', fSearch);
      if (fCustomer) params.set('customer', fCustomer);
      if (fDivision) params.set('division', fDivision);
      if (fDateRange) params.set('dateRange', fDateRange);
      if (fDateFrom) params.set('dateFrom', fDateFrom);
      if (fDateTo) params.set('dateTo', fDateTo);

      const res = await fetch(`/api/orders?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load archived orders');

      setOrders(json.data || []);
      setPagination(json.pagination || null);
      if (json.summary) {
        setArchiveSummary(json.summary);
      }
      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
          divisions: json.filterOptions.divisions || [],
        });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [activeTab]);

  useEffect(() => {
    loadArchiveOrders(page, activeTab);
  }, [loadArchiveOrders, page, activeTab]);

  const handleTabChange = (tab) => {
    setActiveTab(tab);
    setPage(1);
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
    setDivision('');
    setFinalStatus('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const openOrderDetail = async (order) => {
    setSelectedOrder(order);
    setDetailLoading(true);
    setDetailError(null);
    setOrderDetail(null);
    setTimeline(null);

    try {
      const [detailData, timelineData] = await Promise.all([
        fetchOrderDetail(order.orderId),
        fetchOrderTimeline(order.orderId).catch(() => null),
      ]);
      setOrderDetail(detailData);
      setTimeline(timelineData);
    } catch (err) {
      setDetailError(err.message);
    } finally {
      setDetailLoading(false);
    }
  };

  const closeOrderDetail = () => {
    setSelectedOrder(null);
    setOrderDetail(null);
    setTimeline(null);
  };

  // KPI aggregates from API response (calculated across all archived DB records)
  const totalCount = archiveSummary?.totalCount ?? (pagination?.total || orders?.length || 0);
  const deliveredCount = archiveSummary?.deliveredCount ?? (orders ? orders.filter((o) => o.orderStatus === 'Delivered' || o.orderStatus === 'Closed').length : 0);
  const cancelledCount = archiveSummary?.cancelledCount ?? (orders ? orders.filter((o) => o.orderStatus === 'Cancelled').length : 0);
  const totalValue = archiveSummary?.totalArchivedValue ?? (orders ? orders.reduce((sum, o) => sum + (o.totalOrderAmount || o.orderValue || 0), 0) : 0);

  return (
    <div className="space-y-6 pb-12">
      {/* Header & Title */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">All Orders Archive</h1>
          <p className="mt-1 text-sm text-slate-500">
            Complete historical record of all Delivered and Cancelled orders with end-to-end timeline.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadArchiveOrders(page, activeTab)}
          className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 shadow-sm transition-colors hover:bg-slate-50"
        >
          <RefreshCw size={14} className={cn(loading && 'animate-spin')} /> Refresh Archive
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Total Archived Orders</p>
            <div className="rounded-lg bg-blue-50 p-2 text-blue-600">
              <Layers size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{formatNumber(totalCount)}</p>
          <p className="mt-1 text-[11px] text-slate-400">Delivered & Cancelled records</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Delivered Orders</p>
            <div className="rounded-lg bg-emerald-50 p-2 text-emerald-600">
              <PackageCheck size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-700">{formatNumber(deliveredCount)}</p>
          <p className="mt-1 text-[11px] text-emerald-600 font-medium">Successfully completed</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Cancelled Orders</p>
            <div className="rounded-lg bg-rose-50 p-2 text-rose-600">
              <XCircle size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-700">{formatNumber(cancelledCount)}</p>
          <p className="mt-1 text-[11px] text-rose-600 font-medium">Cancelled at any stage</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Total Archived Value</p>
            <div className="rounded-lg bg-indigo-50 p-2 text-indigo-600">
              <TrendingUp size={18} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-indigo-900">{formatCurrency(totalValue)}</p>
          <p className="mt-1 text-[11px] text-slate-400">Cumulative order value</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-slate-200">
        <nav className="-mb-px flex space-x-6 overflow-x-auto">
          {STATUS_TABS.map((tab) => {
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => handleTabChange(tab)}
                className={cn(
                  'whitespace-nowrap border-b-2 py-3 text-sm font-medium transition-colors',
                  active
                    ? 'border-blue-600 text-blue-600 font-semibold'
                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700'
                )}
              >
                {tab}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Filter Bar */}
      <CommonFilterBar
        search={search}
        onSearchChange={(v) => { setSearch(v); setPage(1); }}
        searchPlaceholder="Search by Order ID, Customer, Division, Part..."
        customer={customer}
        onCustomerChange={(v) => { setCustomer(v); setPage(1); }}
        customerOptions={filterOptions.customers}
        division={division}
        onDivisionChange={(v) => { setDivision(v); setPage(1); }}
        divisionOptions={filterOptions.divisions}
        dateRange={dateRange}
        onDateRangeChange={handleDateRangeChange}
        dateFrom={dateFrom}
        onDateFromChange={(v) => { setDateFrom(v); setPage(1); }}
        dateTo={dateTo}
        onDateToChange={(v) => { setDateTo(v); setPage(1); }}
        onClear={handleClearFilters}
      />

      {/* Error / Loading / Content */}
      {error ? (
        <ErrorState message={error} onRetry={() => loadArchiveOrders(page, activeTab)} />
      ) : loading ? (
        <TableSkeleton rows={8} cols={9} />
      ) : orders && orders.length === 0 ? (
        <EmptyState
          title="No Archived Orders Found"
          description="There are no Delivered or Cancelled orders matching your selected criteria."
          actionLabel="Clear Filters"
          onAction={handleClearFilters}
        />
      ) : (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">Order ID / No</th>
                    <th className="px-4 py-3">Order Date</th>
                    <th className="px-4 py-3">Customer Name</th>
                    <th className="px-4 py-3">Division</th>
                    <th className="px-4 py-3">Final Status</th>
                    <th className="px-4 py-3 text-right">Order Amount</th>
                    <th className="px-4 py-3">Product / Summary</th>
                    <th className="px-4 py-3">Completed / Cancelled Date</th>
                    <th className="px-4 py-3">Reason / Details</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {orders.map((row) => {
                    const isCancelled = row.orderStatus === 'Cancelled';
                    const isDelivered = row.orderStatus === 'Delivered' || row.orderStatus === 'Closed';

                    return (
                      <tr key={row.orderId} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          <button
                            type="button"
                            onClick={() => openOrderDetail(row)}
                            className="text-blue-600 hover:text-blue-800 hover:underline font-mono"
                          >
                            {row.orderNumber || row.orderId}
                          </button>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-slate-500">
                          {formatDisplayDate(row.orderDate) || row.orderDate || '—'}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-800 max-w-[180px] truncate" title={row.customerName}>
                          {row.customerName || '—'}
                        </td>
                        <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                          {row.division || '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(row.orderStatus))}>
                            {isCancelled ? <XCircle size={12} /> : <CheckCircle2 size={12} />}
                            {row.orderStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-900 whitespace-nowrap">
                          {formatCurrency(row.totalOrderAmount || row.orderValue)}
                        </td>
                        <td className="px-4 py-3 max-w-[200px] truncate text-slate-600" title={row.productSummary}>
                          {row.productSummary || '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-slate-500">
                          {isCancelled
                            ? (formatDisplayDate(row.cancellationDate) || row.cancellationDate || '—')
                            : (formatDisplayDate(row.deliveryCompletedDate) || row.deliveryCompletedDate || '—')}
                        </td>
                        <td className="px-4 py-3 max-w-[180px] truncate text-slate-500" title={row.cancellationReason}>
                          {isCancelled ? (row.cancellationReason || 'Cancelled') : 'Delivery Completed'}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openOrderDetail(row)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
                          >
                            <Eye size={13} className="text-slate-500" /> View History
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pagination */}
          {pagination && (
            <Pagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              totalRecords={pagination.total}
              limit={pagination.limit}
              onPageChange={(p) => setPage(p)}
            />
          )}
        </div>
      )}

      {/* Order Detail & Complete Timeline Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm overflow-y-auto">
          <div className="relative my-8 w-full max-w-4xl rounded-2xl bg-white p-6 shadow-2xl ring-1 ring-slate-200 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-xl font-bold text-slate-900">
                    Order History: {selectedOrder.orderNumber || selectedOrder.orderId}
                  </h2>
                  <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset', statusBadgeClass(selectedOrder.orderStatus))}>
                    {selectedOrder.orderStatus}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Customer: <span className="font-medium text-slate-800">{selectedOrder.customerName || '—'}</span> ·
                  Order Date: <span className="font-medium text-slate-800">{formatDisplayDate(selectedOrder.orderDate) || '—'}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={closeOrderDetail}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="mt-6 space-y-6">
              {detailLoading ? (
                <div className="flex flex-col items-center justify-center py-12 text-slate-500">
                  <RefreshCw size={24} className="animate-spin text-blue-600" />
                  <p className="mt-2 text-xs font-medium">Loading complete order history & timeline...</p>
                </div>
              ) : detailError ? (
                <ErrorState message={detailError} onRetry={() => openOrderDetail(selectedOrder)} />
              ) : (
                <>
                  {/* Order Financials Summary */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-slate-50 p-4 border border-slate-200">
                    <div>
                      <p className="text-[11px] text-slate-500">Order Value</p>
                      <p className="text-sm font-semibold text-slate-900">{formatCurrency(orderDetail?.order?.orderValue)}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">GST Amount</p>
                      <p className="text-sm font-semibold text-slate-900">{formatCurrency(orderDetail?.order?.gstAmount)}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Total Order Amount</p>
                      <p className="text-sm font-semibold text-blue-700">{formatCurrency(orderDetail?.order?.totalOrderAmount)}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Quotation Ref</p>
                      <p className="text-sm font-semibold text-slate-800">{orderDetail?.order?.quotationNo || '—'}</p>
                    </div>
                  </div>

                  {/* Chronological Tracker Timeline */}
                  <div className="space-y-2">
                    <h3 className="text-sm font-bold text-slate-900">Chronological Order Timeline</h3>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <TrackerTimeline timeline={timeline} />
                    </div>
                  </div>

                  {/* Order Line Items */}
                  <div className="space-y-2">
                    <h3 className="text-sm font-bold text-slate-900">Order Items</h3>
                    <div className="overflow-hidden rounded-xl border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2">Part No</th>
                            <th className="px-3 py-2">Description</th>
                            <th className="px-3 py-2 text-right">Qty</th>
                            <th className="px-3 py-2 text-right">Unit Price</th>
                            <th className="px-3 py-2 text-right">Basic Amount</th>
                            <th className="px-3 py-2 text-right">Total Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {orderDetail?.items?.map((item) => (
                            <tr key={item.orderItemId || item.partNo}>
                              <td className="px-3 py-2 font-mono font-medium text-slate-900">{item.partNo}</td>
                              <td className="px-3 py-2 text-slate-600">{item.description || '—'}</td>
                              <td className="px-3 py-2 text-right font-medium">{item.orderedQty || item.requiredQty}</td>
                              <td className="px-3 py-2 text-right">{formatCurrency(item.unitPrice)}</td>
                              <td className="px-3 py-2 text-right">{formatCurrency(item.basicAmount)}</td>
                              <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatCurrency(item.totalAmount)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Related Records Summary (Invoice, Payment, Dispatch, Delivery) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {orderDetail?.invoice && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                        <p className="text-xs font-semibold text-slate-900">Invoice Reference</p>
                        <p className="text-xs text-slate-600">
                          Number: <span className="font-mono font-medium text-slate-900">{orderDetail.invoice.invoiceNumber}</span>
                        </p>
                        <p className="text-xs text-slate-600">
                          Status: <span className="font-medium text-slate-800">{orderDetail.invoice.invoiceStatus}</span> · Amount: {formatCurrency(orderDetail.invoice.totalInvoiceAmount)}
                        </p>
                      </div>
                    )}

                    {orderDetail?.materialRequest && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                        <p className="text-xs font-semibold text-slate-900">Material Request Reference</p>
                        <p className="text-xs text-slate-600">
                          MR ID: <span className="font-mono font-medium text-slate-900">{orderDetail.materialRequest.mrId}</span>
                        </p>
                        <p className="text-xs text-slate-600">
                          Status: <span className="font-medium text-slate-800">{orderDetail.materialRequest.status}</span> · Shortage Qty: {orderDetail.materialRequest.shortQty}
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div className="mt-6 flex justify-end border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={closeOrderDetail}
                className="rounded-lg bg-slate-100 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
