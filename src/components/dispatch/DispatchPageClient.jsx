'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Eye, Package, Loader2 } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { roleCanAct } from '@/lib/orders/orderLifecycle';

const STATUS_TABS = ['All', 'Pending', 'Completed', 'Cancelled'];

const STATUS_BADGE = {
  Pending: 'bg-amber-50 text-amber-700 ring-amber-200',
  Completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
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

export default function DispatchPageClient() {
  const { role } = useSession();
  const [dispatches, setDispatches] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All');
  const [selectedDispatch, setSelectedDispatch] = useState(null);
  const [dispatchDetail, setDispatchDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [formData, setFormData] = useState(null);

  const loadDispatches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/dispatch');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load dispatches');
      setDispatches(json.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDispatchDetail = useCallback(async (dispatchId) => {
    setDetailLoading(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/dispatch/${dispatchId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load dispatch');
      setDispatchDetail(json.data);
      setFormData({
        dispatchStatus: json.data.dispatchStatus || 'Pending',
        dispatchNumber: json.data.dispatchNumber || '',
        dispatchDate: json.data.dispatchDate || '',
        transporter: json.data.transporter || '',
        vehicleNumber: json.data.vehicleNumber || '',
        lrNumber: json.data.lrNumber || '',
        dispatchQty: json.data.dispatchQty || 0,
        invoiceId: json.data.invoiceId || '',
        dispatchAddress: json.data.dispatchAddress || '',
        preparedBy: json.data.preparedBy || '',
        approvedBy: json.data.approvedBy || '',
        remark: json.data.remark || '',
      });
      setSelectedDispatch(dispatchId);
    } catch (err) {
      setError(err.message);
      setSelectedDispatch(null);
      setDispatchDetail(null);
      setFormData(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleUpdateDispatch = useCallback(async (dispatchId, updates) => {
    setUpdating(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/dispatch/${dispatchId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      await loadDispatchDetail(dispatchId);
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  }, [loadDispatchDetail]);

  const closeDetail = useCallback(() => {
    setSelectedDispatch(null);
    setDispatchDetail(null);
    setFormData(null);
    setUpdateMessage('');
  }, []);

  const handleSaveDispatch = async () => {
    if (!selectedDispatch || !formData) return;
    setUpdating(true);
    setUpdateMessage('');
    try {
      const updates = {
        'Dispatch Number': formData.dispatchNumber,
        'Dispatch Date': formData.dispatchDate,
        'Transporter': formData.transporter,
        'Vehicle Number': formData.vehicleNumber,
        'LR Number': formData.lrNumber,
        'Dispatch Qty': formData.dispatchQty,
        'Invoice ID': formData.invoiceId,
        'Dispatch Address': formData.dispatchAddress,
        'Prepared By': formData.preparedBy,
        'Approved By': formData.approvedBy,
        'Remark': formData.remark,
      };
      const res = await fetch(`/api/dispatch/${selectedDispatch}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      setDispatchDetail(prev => ({ ...prev, ...formData }));
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  };

  useEffect(() => {
    loadDispatches();
  }, [loadDispatches]);

  const visibleDispatches = dispatches?.filter((d) => {
    if (activeTab === 'All') return true;
    return d.dispatchStatus === activeTab;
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
          onClick={loadDispatches}
          className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50"
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={loadDispatches} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={7} />
        </div>
      ) : visibleDispatches.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title={activeTab === 'All' ? 'No dispatches yet' : `No ${activeTab} dispatches`}
            description="Dispatches are created from eligible Orders via the Orders or Invoices page."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Dispatch ID</th>
                <th className="px-4 py-3">Dispatch Number</th>
                <th className="px-4 py-3">Order ID</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Transporter</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Order Lifecycle</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleDispatches.map((d) => (
                <tr key={d.dispatchId} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{d.dispatchId}</td>
                  <td className="px-4 py-3 text-slate-600">{d.dispatchNumber || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{d.orderId || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{d.customerId || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{d.transporter || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(d.dispatchStatus))}>
                      {d.dispatchStatus}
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
                      onClick={() => loadDispatchDetail(d.dispatchId)}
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
            {formatNumber(visibleDispatches.length)} dispatch(es)
          </p>
        </div>
      )}

      {selectedDispatch && dispatchDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Dispatch: {dispatchDetail.dispatchId}</h3>
                <p className="text-sm text-slate-500">Order: {dispatchDetail.orderId || '—'}</p>
                {dispatchDetail.orderLifecycle && (
                  <span className={cn('mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', lifecycleBadgeClass(dispatchDetail.orderLifecycle))}>
                    Lifecycle: {dispatchDetail.orderLifecycle}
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
                      <label className="block text-xs text-slate-500 mb-1">Dispatch Status</label>
                      <select
                        value={formData.dispatchStatus}
                        disabled
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      >
                        <option value="Pending">Pending</option>
                        <option value="Completed">Completed</option>
                        <option value="Cancelled">Cancelled</option>
                      </select>
                      <p className="mt-1 text-[11px] text-slate-400">Status advances via Complete Dispatch only</p>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Dispatch Number</label>
                      <input
                        type="text"
                        value={formData.dispatchNumber}
                        onChange={(e) => setFormData(prev => ({ ...prev, dispatchNumber: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Dispatch Date</label>
                      <input
                        type="date"
                        value={formData.dispatchDate}
                        onChange={(e) => setFormData(prev => ({ ...prev, dispatchDate: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Transporter</label>
                      <input
                        type="text"
                        value={formData.transporter}
                        onChange={(e) => setFormData(prev => ({ ...prev, transporter: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Vehicle Number</label>
                      <input
                        type="text"
                        value={formData.vehicleNumber}
                        onChange={(e) => setFormData(prev => ({ ...prev, vehicleNumber: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">LR Number</label>
                      <input
                        type="text"
                        value={formData.lrNumber}
                        onChange={(e) => setFormData(prev => ({ ...prev, lrNumber: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Dispatch Qty</label>
                      <input
                        type="number"
                        value={formData.dispatchQty}
                        onChange={(e) => setFormData(prev => ({ ...prev, dispatchQty: parseFloat(e.target.value) || 0 }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Invoice ID</label>
                      <input
                        type="text"
                        value={formData.invoiceId}
                        onChange={(e) => setFormData(prev => ({ ...prev, invoiceId: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Customer ID</label>
                      <input
                        type="text"
                        value={dispatchDetail.customerId || ''}
                        disabled
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-slate-50 text-slate-500"
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <label className="block text-xs text-slate-500 mb-1">Dispatch Address</label>
                    <textarea
                      value={formData.dispatchAddress}
                      onChange={(e) => setFormData(prev => ({ ...prev, dispatchAddress: e.target.value }))}
                      disabled={updating}
                      rows={2}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                    />
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Prepared By</label>
                      <input
                        type="text"
                        value={formData.preparedBy}
                        onChange={(e) => setFormData(prev => ({ ...prev, preparedBy: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Approved By</label>
                      <input
                        type="text"
                        value={formData.approvedBy}
                        onChange={(e) => setFormData(prev => ({ ...prev, approvedBy: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <label className="block text-xs text-slate-500 mb-1">Remark</label>
                    <textarea
                      value={formData.remark}
                      onChange={(e) => setFormData(prev => ({ ...prev, remark: e.target.value }))}
                      disabled={updating}
                      rows={3}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleSaveDispatch}
                      disabled={updating}
                      className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 transition-colors disabled:opacity-60"
                    >
                      Save Changes
                    </button>
                  </div>

                  {/* ONE next action — Complete Dispatch (Logistics only). No Create Delivery here. */}
                  {dispatchDetail.dispatchStatus !== 'Cancelled'
                    && dispatchDetail.orderLifecycle === 'Dispatch'
                    && roleCanAct('completeDispatch', role) && (
                    <div className="border-t border-slate-200 pt-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm font-medium text-slate-700">Complete Dispatch</p>
                          <p className="text-xs text-slate-500">Advances Order lifecycle Dispatch → Delivery</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleUpdateDispatch(selectedDispatch, { 'Dispatch Status': 'Completed' })}
                          disabled={updating}
                          className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-60"
                        >
                          {updating ? 'Saving...' : 'Complete Dispatch'}
                        </button>
                      </div>
                    </div>
                  )}

                  {dispatchDetail.dispatchStatus === 'Pending' && dispatchDetail.orderLifecycle !== 'Dispatch' && dispatchDetail.orderLifecycle !== 'Delivery' && (
                    <div className="border-t border-slate-200 pt-4">
                      <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-200">
                        Order lifecycle is "{dispatchDetail.orderLifecycle || 'unknown'}" — complete payment verification first.
                      </p>
                    </div>
                  )}

                  {dispatchDetail.orderLifecycle === 'Delivery' && (
                    <div className="border-t border-slate-200 pt-4">
                      <p className="rounded-lg bg-teal-50 px-3 py-2 text-xs font-medium text-teal-700 ring-1 ring-inset ring-teal-200">
                        Dispatch ready — next action is on the Delivery page.
                      </p>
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
