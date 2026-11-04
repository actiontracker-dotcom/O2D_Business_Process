'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Eye } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatNumber } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { moduleCanAct, LIFECYCLE_TABS, LIFECYCLE_BADGE_CLASS } from '@/lib/orders/orderLifecycle';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { computePresetDates } from '@/lib/utils/datePresets';
import Pagination from '@/components/tables/Pagination';

// Single master Order Lifecycle Status — identical on every module page.
const STATUS_TABS = ['Active Delivery', 'Delivered History', 'All Delivery (History)', ...LIFECYCLE_TABS];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function DeliveryPageClient() {
  const { role, moduleAccess } = useSession();
  const user = { role, moduleAccess };
  const [deliveries, setDeliveries] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('Active Delivery');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);
  const [selectedDelivery, setSelectedDelivery] = useState(null);
  const [deliveryDetail, setDeliveryDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [formData, setFormData] = useState(null);

  // Filter states
  const [search, setSearch] = useState('');
  const [customer, setCustomer] = useState('');
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [], statuses: [] });

  const loadDeliveries = useCallback(async (pageNum = 1) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });
      params.set('status', activeTab === 'Active Delivery' ? 'active' : 'all');
      if (search) params.set('search', search);
      if (customer) params.set('customer', customer);
      if (deliveryStatusFilter) params.set('deliveryStatus', deliveryStatusFilter);
      if (dateRange) params.set('dateRange', dateRange);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);

      const res = await fetch(`/api/delivery?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load deliveries');
      setDeliveries(json.data || []);
      setPagination(json.pagination || null);
      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
          statuses: json.filterOptions.statuses || [],
        });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [activeTab, search, customer, deliveryStatusFilter, dateRange, dateFrom, dateTo]);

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

  const loadDeliveryDetail = useCallback(async (deliveryId) => {
    setDetailLoading(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/delivery/${deliveryId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load delivery');
      setDeliveryDetail(json.data);
      setSelectedDelivery(deliveryId);
      setFormData({
        deliveryStatus: json.data.deliveryStatus || 'Pending',
        deliveryDate: json.data.deliveryDate || '',
        receivedBy: json.data.receivedBy || '',
        receiverContact: json.data.receiverContact || '',
        podNumber: json.data.podNumber || '',
        deliveryRemark: json.data.deliveryRemark || '',
      });
    } catch (err) {
      setError(err.message);
      setSelectedDelivery(null);
      setDeliveryDetail(null);
      setFormData(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleUpdateDelivery = useCallback(async (deliveryId, updates) => {
    setUpdating(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/delivery/${deliveryId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');

      // Refresh detail + list from backend so table shows persisted values.
      await loadDeliveryDetail(deliveryId);
      await loadDeliveries();

      if (updates['Delivery Status'] === 'Completed') {
        const life = json.orderLifecycle;
        setUpdateMessage(
          life === 'Delivered'
            ? 'Delivery completed — Order Status set to Delivered.'
            : `Delivery completed${life ? ` — Order Status: ${life}` : ''}.`
        );
      } else {
        setUpdateMessage('Updated successfully');
      }
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
      // Still refresh so a partial success (Delivery written, Order failed) is visible.
      await loadDeliveryDetail(deliveryId).catch(() => {});
      await loadDeliveries().catch(() => {});
    } finally {
      setUpdating(false);
    }
  }, [loadDeliveryDetail, loadDeliveries]);

  const closeDetail = useCallback(() => {
    setSelectedDelivery(null);
    setDeliveryDetail(null);
    setFormData(null);
    setUpdateMessage('');
  }, []);

  const handleSaveDelivery = async () => {
    if (!selectedDelivery || !formData) return;
    setUpdating(true);
    setUpdateMessage('');
    try {
      const updates = {
        'Delivery Date': formData.deliveryDate,
        'Received By': formData.receivedBy,
        'Receiver Contact': formData.receiverContact,
        'POD Number': formData.podNumber,
        'Delivery Remark': formData.deliveryRemark,
      };
      const res = await fetch(`/api/delivery/${selectedDelivery}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      await loadDeliveryDetail(selectedDelivery);
      await loadDeliveries();
      setUpdateMessage('Updated successfully');
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  };

  useEffect(() => {
    loadDeliveries();
  }, [loadDeliveries]);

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
          <TableSkeleton rows={8} cols={8} />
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
                <th className="px-4 py-3">Received By</th>
                <th className="px-4 py-3">Order Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleDeliveries.map((d) => (
                <tr key={d.deliveryId} className="hover:bg-slate-50">
                  <td className="px-4 py-3 text-slate-700">{d.customerName || d.customerId || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{d.deliveryDate || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{d.receivedBy || '—'}</td>
                  <td className="px-4 py-3">
                    {d.orderLifecycle ? (
                      <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(d.orderLifecycle))}>
                        {d.orderLifecycle}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => loadDeliveryDetail(d.deliveryId)}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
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

      {selectedDelivery && deliveryDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Delivery: {deliveryDetail.deliveryId}</h3>
                <p className="text-sm text-slate-500">Dispatch: {deliveryDetail.dispatchId || '—'} | Order: {deliveryDetail.orderId || '—'}</p>
                <p className="text-sm text-slate-600 font-medium">Customer: {deliveryDetail.customerName || deliveryDetail.customerId || '—'}</p>
                {deliveryDetail.orderLifecycle && (
                  <span className={cn('mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(deliveryDetail.orderLifecycle))}>
                    Order Status: {deliveryDetail.orderLifecycle}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={closeDetail}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="flex-1 overflow-auto px-6 py-4">
              {detailLoading ? (
                <TableSkeleton rows={5} cols={4} />
              ) : formData ? (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Order Status</label>
                      <span className={cn('inline-flex rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', statusBadgeClass(deliveryDetail?.orderLifecycle))}>
                        {deliveryDetail?.orderLifecycle || '—'}
                      </span>
                      <p className="mt-1 text-[11px] text-slate-400">Advances via Complete Delivery only</p>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Delivery Date</label>
                      <input
                        type="date"
                        value={formData.deliveryDate}
                        onChange={(e) => setFormData(prev => ({ ...prev, deliveryDate: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Customer ID</label>
                      <input
                        type="text"
                        value={deliveryDetail.customerId || ''}
                        disabled
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-slate-50 text-slate-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Received By</label>
                      <input
                        type="text"
                        value={formData.receivedBy}
                        onChange={(e) => setFormData(prev => ({ ...prev, receivedBy: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Receiver Contact</label>
                      <input
                        type="text"
                        value={formData.receiverContact}
                        onChange={(e) => setFormData(prev => ({ ...prev, receiverContact: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">POD Number</label>
                      <input
                        type="text"
                        value={formData.podNumber}
                        onChange={(e) => setFormData(prev => ({ ...prev, podNumber: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <label className="block text-xs text-slate-500 mb-1">Delivery Remark</label>
                    <textarea
                      value={formData.deliveryRemark}
                      onChange={(e) => setFormData(prev => ({ ...prev, deliveryRemark: e.target.value }))}
                      disabled={updating}
                      rows={3}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                    />
                  </div>

                  <div className="flex justify-end gap-3">
                    {/* ONE next action — Complete Delivery (Logistics only).
                        Visible for any non-completed delivery so Complete can fix
                        an out-of-sync Order lifecycle (e.g. still Processing). */}
                    {deliveryDetail.deliveryStatus !== 'Cancelled'
                      && deliveryDetail.deliveryStatus !== 'Completed'
                      && moduleCanAct('completeDelivery', user) && (
                      <button
                        type="button"
                        onClick={() => handleUpdateDelivery(selectedDelivery, { 'Delivery Status': 'Completed' })}
                        disabled={updating}
                        className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors disabled:opacity-60"
                      >
                        {updating ? 'Saving...' : 'Complete Delivery'}
                      </button>
                    )}
                    {deliveryDetail.orderLifecycle && (
                      <span className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200">
                        Order Status: {deliveryDetail.orderLifecycle}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleSaveDelivery}
                      disabled={updating}
                      className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 transition-colors disabled:opacity-60"
                    >
                      Save Changes
                    </button>
                  </div>

                  {deliveryDetail.documents && deliveryDetail.documents.length > 0 && (
                    <div className="border-t border-slate-200 pt-4">
                      <h4 className="text-sm font-medium text-slate-700 mb-3">POD Documents ({deliveryDetail.documents.length})</h4>
                      <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg">
                        <table className="min-w-full divide-y divide-slate-200 text-xs">
                          <thead className="bg-slate-50 sticky top-0">
                            <tr>
                              <th className="px-3 py-2 text-left font-medium text-slate-500">Type</th>
                              <th className="px-3 py-2 text-left font-medium text-slate-500">File URL</th>
                              <th className="px-3 py-2 text-left font-medium text-slate-500">Uploaded Date</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white">
                            {deliveryDetail.documents.map((doc) => (
                              <tr key={doc.documentId}>
                                <td className="px-3 py-2 text-slate-600">{doc.documentType}</td>
                                <td className="px-3 py-2">
                                  {doc.fileUrl ? (
                                    <a href={doc.fileUrl} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline truncate block max-w-[200px]">
                                      {doc.fileUrl}
                                    </a>
                                  ) : '—'}
                                </td>
                                <td className="px-3 py-2 text-slate-600">{doc.uploadedDate || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {updateMessage && (
                    <p className={`rounded-lg px-3 py-2 text-xs font-medium ${updateMessage.startsWith('Error') ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'}`}>
                      {updateMessage}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-slate-500">No data found.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
