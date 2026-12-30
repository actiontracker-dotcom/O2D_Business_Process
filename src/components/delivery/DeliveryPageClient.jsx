'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw, X } from 'lucide-react';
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
  const [pendingDispatches, setPendingDispatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('Active Delivery');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);
  const [selectedDispatch, setSelectedDispatch] = useState(null);
  const [podForm, setPodForm] = useState({ receivedBy: '', receiverContact: '', podNumber: '', podFile: '', deliveryRemark: '' });
  const [podQtys, setPodQtys] = useState({});
  const [submittingPod, setSubmittingPod] = useState(false);
  const [podError, setPodError] = useState('');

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
      setPendingDispatches(json.pendingDispatches || []);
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

  const openPodModal = (pd) => {
    setSelectedDispatch(pd);
    setPodError('');
    setPodForm({ receivedBy: '', receiverContact: '', podNumber: '', podFile: '', deliveryRemark: '' });
    const initial = {};
    (pd.items || []).forEach((it) => { initial[it.dispatchItemId] = it.remainingQty; });
    setPodQtys(initial);
  };

  const handlePodSubmit = async (e) => {
    e.preventDefault();
    if (!selectedDispatch) return;
    if (!podForm.receivedBy.trim()) { setPodError('Received By is required.'); return; }
    if (!podForm.podNumber.trim() && !podForm.podFile.trim()) { setPodError('POD Number or POD File reference is required.'); return; }
    const selectedItems = (selectedDispatch.items || [])
      .map((it) => ({ dispatchItemId: it.dispatchItemId, qty: Number(podQtys[it.dispatchItemId] ?? it.remainingQty) }))
      .filter((it) => it.qty > 0);
    if (!selectedItems.length) { setPodError('Enter at least one item quantity to deliver.'); return; }

    setSubmittingPod(true);
    setPodError('');
    try {
      const res = await fetch('/api/delivery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dispatchId: selectedDispatch.dispatchId,
          ...podForm,
          items: selectedItems,
          operationId: crypto.randomUUID(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to record delivery');
      setSelectedDispatch(null);
      router.push(`/delivery/${json.deliveryId}`);
    } catch (err) {
      setPodError(err.message);
    } finally {
      setSubmittingPod(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {['Active Delivery', 'All Delivery (History)'].map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => { setActiveTab(tab); setPage(1); }}
            className={cn(
              'rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors',
              activeTab === tab
                ? 'bg-teal-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
            )}
          >
            {tab}
          </button>
        ))}
      </div>
      <CommonFilterBar
        stageTitle={activeTab === 'Active Delivery' ? 'Active Delivery Stage' : 'All Deliveries'}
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

      {!loading && !error && pendingDispatches.length > 0 && (
        <div className="table-shell overflow-hidden rounded-xl border border-teal-200 bg-white shadow-sm">
          <div className="border-b border-teal-100 bg-teal-50/80 px-4 py-2.5 flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wide text-teal-900">
              Dispatched Batches — Awaiting Delivery & POD ({pendingDispatches.length})
            </h2>
            <span className="text-[11px] text-teal-700">Click to fill delivery & POD details</span>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Dispatch Date</th>
                  <th className="px-4 py-2.5">Transporter</th>
                  <th className="px-4 py-2.5">Vehicle No</th>
                  <th className="px-4 py-2.5">LR No</th>
                  <th className="px-4 py-2.5">Address</th>
                  <th className="px-4 py-2.5">Pending Qty</th>
                  <th className="px-4 py-2.5">Payment Status</th>
                  <th className="px-4 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {pendingDispatches.map((pd) => {
                  const fin = pd.financialSummary || { status: 'UNPAID', outstandingAmount: 0 };
                  return (
                    <tr
                      key={pd.dispatchId}
                      className="hover:bg-teal-50/40 cursor-pointer"
                      onClick={() => openPodModal(pd)}
                    >
                      <td className="px-4 py-2.5 font-medium text-slate-800">
                        <div>{pd.customerName || pd.customerId || '—'}</div>
                        <div className="font-mono text-[10px] text-slate-400">{pd.orderId}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">{pd.dispatchDate ? formatDisplayDate(pd.dispatchDate) : '—'}</td>
                      <td className="px-4 py-2.5 text-slate-700 font-medium">{pd.transporter || '—'}</td>
                      <td className="px-4 py-2.5 text-slate-600">{pd.vehicleNumber || '—'}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">{pd.lrNumber || '—'}</td>
                      <td className="px-4 py-2.5 text-slate-600 max-w-[180px] truncate" title={pd.address || '—'}>{pd.address || '—'}</td>
                      <td className="px-4 py-2.5">
                        <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                          {pd.totalRemainingQty} / {pd.totalDispatchedQty} Pending
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        {fin.status === 'PAID' ? (
                          <span className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200">
                            Fully Paid
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200">
                            {formatCurrency(fin.outstandingAmount || fin.totalAmount || 0)} Pending
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); openPodModal(pd); }}
                          className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                        >
                          Record Delivery →
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {error ? (
        <ErrorState message={error} onRetry={loadDeliveries} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={9} />
        </div>
      ) : visibleDeliveries.length === 0 ? (
        pendingDispatches.length === 0 ? (
          <div className="table-shell">
            <EmptyState
              title="No deliveries found"
              description="Deliveries are created from Dispatched orders via the Dispatch page."
            />
          </div>
        ) : null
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
      {selectedDispatch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4" onClick={() => setSelectedDispatch(null)}>
          <div className="relative w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Record Delivery & POD</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedDispatch.customerName} · {selectedDispatch.orderId} · {selectedDispatch.transporter || selectedDispatch.lrNumber || selectedDispatch.vehicleNumber}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedDispatch(null)} className="text-slate-400 hover:text-slate-600"><X size={18} /></button>
            </div>
            <form onSubmit={handlePodSubmit} className="space-y-4 text-xs">
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="p-2">Part No</th>
                      <th className="p-2 text-right">Dispatched</th>
                      <th className="p-2 text-right">Pending</th>
                      <th className="p-2 text-right">Deliver Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(selectedDispatch.items || []).map((it) => (
                      <tr key={it.dispatchItemId}>
                        <td className="p-2 font-mono font-medium text-slate-800">{it.partNo}</td>
                        <td className="p-2 text-right">{it.dispatchedQty}</td>
                        <td className="p-2 text-right font-semibold text-amber-700">{it.remainingQty}</td>
                        <td className="p-2 text-right">
                          <input
                            type="number"
                            min="0"
                            max={it.remainingQty}
                            step="any"
                            value={podQtys[it.dispatchItemId] ?? it.remainingQty}
                            onChange={(e) => setPodQtys((prev) => ({ ...prev, [it.dispatchItemId]: e.target.value }))}
                            className="w-16 rounded border border-slate-300 p-1 text-right font-bold text-teal-700"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <label className="block">
                <span className="font-medium text-slate-700">Received By *</span>
                <input
                  type="text"
                  required
                  placeholder="Person name at receiving end"
                  value={podForm.receivedBy}
                  onChange={(e) => setPodForm((prev) => ({ ...prev, receivedBy: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs"
                />
              </label>

              <label className="block">
                <span className="font-medium text-slate-700">Receiver Contact</span>
                <input
                  type="text"
                  placeholder="Phone number"
                  value={podForm.receiverContact}
                  onChange={(e) => setPodForm((prev) => ({ ...prev, receiverContact: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs"
                />
              </label>

              <label className="block">
                <span className="font-medium text-slate-700">POD Number *</span>
                <input
                  type="text"
                  placeholder="Proof of Delivery Number"
                  value={podForm.podNumber}
                  onChange={(e) => setPodForm((prev) => ({ ...prev, podNumber: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs"
                />
              </label>

              <label className="block">
                <span className="font-medium text-slate-700">POD File URL / Reference</span>
                <input
                  type="text"
                  placeholder="URL or document reference"
                  value={podForm.podFile}
                  onChange={(e) => setPodForm((prev) => ({ ...prev, podFile: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs"
                />
              </label>

              <label className="block">
                <span className="font-medium text-slate-700">Delivery Remark</span>
                <input
                  type="text"
                  placeholder="Optional remark"
                  value={podForm.deliveryRemark}
                  onChange={(e) => setPodForm((prev) => ({ ...prev, deliveryRemark: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-xs"
                />
              </label>

              {podError && <p className="text-xs font-medium text-rose-600">{podError}</p>}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setSelectedDispatch(null)} className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50">
                  Cancel
                </button>
                <button type="submit" disabled={submittingPod} className="rounded-lg bg-teal-600 px-4 py-1.5 font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
                  {submittingPod ? 'Submitting...' : 'Save Delivery & POD'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
