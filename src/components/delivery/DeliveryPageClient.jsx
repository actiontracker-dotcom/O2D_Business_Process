'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Eye } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatNumber } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { roleCanAct } from '@/lib/orders/orderLifecycle';

const STATUS_TABS = ['All', 'Pending', 'In Transit', 'Delivered', 'Verified', 'Completed', 'Cancelled'];

const STATUS_BADGE = {
  Pending: 'bg-amber-50 text-amber-700 ring-amber-200',
  'In Transit': 'bg-blue-50 text-blue-700 ring-blue-200',
  Delivered: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Verified: 'bg-violet-50 text-violet-700 ring-violet-200',
  Completed: 'bg-slate-100 text-slate-700 ring-slate-300',
  Cancelled: 'bg-rose-50 text-rose-700 ring-rose-200',
};

function statusBadgeClass(status) {
  return STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

const LIFECYCLE_BADGE = {
  Processing: 'bg-amber-50 text-amber-700 ring-amber-200',
  'Material Required': 'bg-violet-50 text-violet-700 ring-violet-200',
  'Material Available': 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Invoice: 'bg-blue-50 text-blue-700 ring-blue-200',
  Payment: 'bg-cyan-50 text-cyan-700 ring-cyan-200',
  Dispatch: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  Delivery: 'bg-teal-50 text-teal-700 ring-teal-200',
  Delivered: 'bg-emerald-100 text-emerald-800 ring-emerald-300',
  Cancelled: 'bg-rose-50 text-rose-700 ring-rose-200',
  Closed: 'bg-slate-100 text-slate-600 ring-slate-300',
};

function lifecycleBadgeClass(status) {
  return LIFECYCLE_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function DeliveryPageClient() {
  const { role } = useSession();
  const [deliveries, setDeliveries] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All');
  const [selectedDelivery, setSelectedDelivery] = useState(null);
  const [deliveryDetail, setDeliveryDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [formData, setFormData] = useState(null);

  const loadDeliveries = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/delivery');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load deliveries');
      setDeliveries(json.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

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
            ? 'Delivery completed — Order lifecycle set to Delivered.'
            : `Delivery completed${life ? ` — Order lifecycle: ${life}` : ''}.`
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

  const visibleDeliveries = deliveries?.filter((d) => {
    if (activeTab === 'All') return true;
    return d.deliveryStatus === activeTab;
  }) || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                activeTab === tab
                  ? 'bg-navy-900 text-white'
                  : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50'
              )}
            >
              {tab}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={loadDeliveries}
          className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50"
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={loadDeliveries} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={7} />
        </div>
      ) : visibleDeliveries.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title={activeTab === 'All' ? 'No deliveries yet' : `No ${activeTab} deliveries`}
            description="Deliveries are created from Dispatched orders via the Dispatch page."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Delivery ID</th>
                <th className="px-4 py-3">Dispatch ID</th>
                <th className="px-4 py-3">Order ID</th>
                <th className="px-4 py-3">Delivery Date</th>
                <th className="px-4 py-3">Received By</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Order Lifecycle</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleDeliveries.map((d) => (
                <tr key={d.deliveryId} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{d.deliveryId}</td>
                  <td className="px-4 py-3 text-slate-600">{d.dispatchId || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{d.orderId || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{d.deliveryDate || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{d.receivedBy || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(d.deliveryStatus))}>
                      {d.deliveryStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {d.orderLifecycle ? (
                      <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', lifecycleBadgeClass(d.orderLifecycle))}>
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
          <p className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-500">
            {formatNumber(visibleDeliveries.length)} delivery(ies)
          </p>
        </div>
      )}

      {selectedDelivery && deliveryDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Delivery: {deliveryDetail.deliveryId}</h3>
                <p className="text-sm text-slate-500">Dispatch: {deliveryDetail.dispatchId || '—'} | Order: {deliveryDetail.orderId || '—'}</p>
                {deliveryDetail.orderLifecycle && (
                  <span className={cn('mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', lifecycleBadgeClass(deliveryDetail.orderLifecycle))}>
                    Lifecycle: {deliveryDetail.orderLifecycle}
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
                      <label className="block text-xs text-slate-500 mb-1">Delivery Status</label>
                      <select
                        value={formData.deliveryStatus}
                        disabled
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      >
                        <option value="Pending">Pending</option>
                        <option value="In Transit">In Transit</option>
                        <option value="Delivered">Delivered</option>
                        <option value="Verified">Verified</option>
                        <option value="Completed">Completed</option>
                        <option value="Cancelled">Cancelled</option>
                      </select>
                      <p className="mt-1 text-[11px] text-slate-400">Status advances via Complete Delivery only</p>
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
                      && roleCanAct('completeDelivery', role) && (
                      <button
                        type="button"
                        onClick={() => handleUpdateDelivery(selectedDelivery, { 'Delivery Status': 'Completed' })}
                        disabled={updating}
                        className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors disabled:opacity-60"
                      >
                        {updating ? 'Saving...' : 'Complete Delivery'}
                      </button>
                    )}
                    {deliveryDetail.deliveryStatus === 'Completed' && (
                      <span className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
                        Delivery Completed{deliveryDetail.orderLifecycle ? ` · Order ${deliveryDetail.orderLifecycle}` : ''}
                      </span>
                    )}
                    {deliveryDetail.orderLifecycle && deliveryDetail.orderLifecycle !== 'Delivery' && deliveryDetail.deliveryStatus !== 'Completed' && (
                      <span className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200">
                        Lifecycle: {deliveryDetail.orderLifecycle}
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
                              <th className="px-3 py-2 text-left font-medium text-slate-500">Document ID</th>
                              <th className="px-3 py-2 text-left font-medium text-slate-500">Type</th>
                              <th className="px-3 py-2 text-left font-medium text-slate-500">File URL</th>
                              <th className="px-3 py-2 text-left font-medium text-slate-500">Uploaded Date</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white">
                            {deliveryDetail.documents.map((doc) => (
                              <tr key={doc.documentId}>
                                <td className="px-3 py-2 font-medium text-slate-800">{doc.documentId}</td>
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
