'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Loader2, Eye, ExternalLink, ShoppingCart, Cpu } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS = ['All', 'Pending', 'Approved', 'Cancelled'];

const MR_STATUS_BADGE = {
  Pending: 'bg-amber-50 text-amber-700 ring-amber-200',
  Approved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Cancelled: 'bg-slate-100 text-slate-700 ring-slate-300',
};

const PROCUREMENT_TYPE_BADGE = {
  Pending: 'bg-slate-50 text-slate-600 ring-slate-200',
  Purchase: 'bg-blue-50 text-blue-700 ring-blue-200',
  OEM: 'bg-violet-50 text-violet-700 ring-violet-200',
};

function mrStatusBadgeClass(status) {
  return MR_STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

function procurementTypeBadgeClass(type) {
  return PROCUREMENT_TYPE_BADGE[type] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function MaterialRequestsPageClient() {
  const [materialRequests, setMaterialRequests] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All');
  const [selectedMR, setSelectedMR] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [creatingPO, setCreatingPO] = useState(false);
  const [poMessage, setPOMessage] = useState('');
  const [creatingOem, setCreatingOem] = useState(false);
  const [oemMessage, setOemMessage] = useState('');

  const loadMaterialRequests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/material-requests');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load material requests');
      setMaterialRequests(json.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMRDetail = useCallback(async (mrId) => {
    setDetailLoading(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/material-requests/${mrId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load material request');
      setSelectedMR(json.data);
    } catch (err) {
      setError(err.message);
      setSelectedMR(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleUpdateMR = useCallback(async (mrId, updates) => {
    setUpdating(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/material-requests/${mrId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      await loadMRDetail(mrId);
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  }, [loadMRDetail]);

  const handleCreatePO = useCallback(async (mrId) => {
    if (!window.confirm('Create a Purchase Order for this Material Request?')) {
      return;
    }
    setCreatingPO(true);
    setPOMessage('');
    try {
      const res = await fetch('/api/purchase-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ materialRequestId: mrId }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.existingPOId) {
          setPOMessage(`PO already exists: ${json.existingPONumber || json.existingPOId}`);
        } else {
          throw new Error(json.error || 'Failed to create purchase order');
        }
      } else {
        setPOMessage(`Purchase Order created: ${json.poNumber}`);
        await loadMaterialRequests();
      }
    } catch (err) {
      setPOMessage(`Error: ${err.message}`);
    } finally {
      setCreatingPO(false);
    }
  }, [loadMaterialRequests]);

  const handleCreateOem = useCallback(async (mrId) => {
    if (!window.confirm('Create an OEM Order for this Material Request?')) {
      return;
    }
    setCreatingOem(true);
    setOemMessage('');
    try {
      const res = await fetch('/api/oem-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ materialRequestId: mrId }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.existingOemOrderId) {
          setOemMessage(`OEM Order already exists: ${json.existingOemOrderNumber || json.existingOemOrderId}`);
        } else {
          throw new Error(json.error || 'Failed to create OEM order');
        }
      } else {
        setOemMessage(`OEM Order created: ${json.oemOrderNumber}`);
        await loadMaterialRequests();
      }
    } catch (err) {
      setOemMessage(`Error: ${err.message}`);
    } finally {
      setCreatingOem(false);
    }
  }, [loadMaterialRequests]);

  const closeDetail = useCallback(() => {
    setSelectedMR(null);
    setUpdateMessage('');
    setPOMessage('');
    setOemMessage('');
  }, []);

  useEffect(() => {
    loadMaterialRequests();
  }, [loadMaterialRequests]);

  const visibleMRs = useMemo(() => {
    if (!materialRequests) return [];
    if (activeTab === 'All') return materialRequests;
    return materialRequests.filter((mr) => (mr.requestStatus || '').toLowerCase() === activeTab.toLowerCase());
  }, [materialRequests, activeTab]);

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
          onClick={loadMaterialRequests}
          className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50"
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={loadMaterialRequests} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={8} />
        </div>
      ) : visibleMRs.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title={activeTab === 'All' ? 'No material requests yet' : `No ${activeTab} material requests`}
            description="Material Requests are created from Order Items with shortages."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">MR ID</th>
                <th className="px-4 py-3">Order ID</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Part No</th>
                <th className="px-4 py-3 text-right">Short Qty</th>
                <th className="px-4 py-3">Procurement</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Request Date</th>
                <th className="px-4 py-3">Requested By</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleMRs.map((mr) => (
                <tr key={mr.mrId} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{mr.mrId}</td>
                  <td className="px-4 py-3 text-slate-700">{mr.orderId || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{mr.customerName || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{mr.partNo || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-rose-700">{formatNumber(mr.shortQty || 0)}</td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', procurementTypeBadgeClass(mr.procurementType))}>
                      {mr.procurementType || 'Pending'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', mrStatusBadgeClass(mr.requestStatus))}>
                      {mr.requestStatus}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {mr.requestDate ? formatDisplayDate(mr.requestDate) : '—'}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{mr.requestedBy || '—'}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => loadMRDetail(mr.mrId)}
                        className="flex items-center gap-1 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
                        title="View details"
                      >
                        <Eye size={14} />
                      </button>
                      {mr.procurementType === 'Purchase' && mr.requestStatus !== 'Cancelled' && (mr.shortQty || 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => handleCreatePO(mr.mrId)}
                          disabled={creatingPO}
                          className="flex items-center gap-1 px-2 py-1 text-xs text-blue-600 hover:text-blue-900 hover:bg-blue-50 rounded transition-colors disabled:opacity-60"
                          title="Create Purchase Order"
                        >
                          {creatingPO ? <Loader2 size={14} className="animate-spin" /> : <ShoppingCart size={14} />}
                        </button>
                      )}
                      {mr.procurementType === 'OEM' && mr.requestStatus !== 'Cancelled' && (mr.shortQty || 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => handleCreateOem(mr.mrId)}
                          disabled={creatingOem}
                          className="flex items-center gap-1 px-2 py-1 text-xs text-violet-600 hover:text-violet-900 hover:bg-violet-50 rounded transition-colors disabled:opacity-60"
                          title="Create OEM Order"
                        >
                          {creatingOem ? <Loader2 size={14} className="animate-spin" /> : <Cpu size={14} />}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-500">
            {formatNumber(visibleMRs.length)} material request(s)
          </p>
        </div>
      )}

      {selectedMR && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Material Request: {selectedMR.mrId}</h3>
                <p className="text-sm text-slate-500">{selectedMR.orderId}</p>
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
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-xs text-slate-500">Customer</p>
                      <p className="font-medium">{selectedMR.customerName || '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Part No</p>
                      <p className="font-medium">{selectedMR.partNo || '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">Description</p>
                      <p className="font-medium">{selectedMR.description || '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">UOM</p>
                      <p className="font-medium">{selectedMR.uom || '—'}</p>
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Quantity Details</h4>
                    <div className="grid grid-cols-4 gap-4 text-sm">
                      <div className="text-center p-3 bg-slate-50 rounded-lg">
                        <p className="text-xs text-slate-500">Required</p>
                        <p className="text-lg font-bold text-slate-900">{formatNumber(selectedMR.requiredQty || 0)}</p>
                      </div>
                      <div className="text-center p-3 bg-emerald-50 rounded-lg">
                        <p className="text-xs text-emerald-700">Available</p>
                        <p className="text-lg font-bold text-emerald-900">{formatNumber(selectedMR.availableQty || 0)}</p>
                      </div>
                      <div className="text-center p-3 bg-blue-50 rounded-lg">
                        <p className="text-xs text-blue-700">Reserved</p>
                        <p className="text-lg font-bold text-blue-900">{formatNumber(selectedMR.reservedQty || 0)}</p>
                      </div>
                      <div className="text-center p-3 bg-rose-50 rounded-lg">
                        <p className="text-xs text-rose-700">Short (MR Qty)</p>
                        <p className="text-lg font-bold text-rose-900">{formatNumber(selectedMR.shortQty || 0)}</p>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Status & Dates</h4>
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Procurement Type</label>
                        <select
                          value={selectedMR.procurementType || 'Pending'}
                          onChange={(e) => handleUpdateMR(selectedMR.mrId, { 'Procurement Type': e.target.value })}
                          disabled={updating}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                        >
                          <option value="Pending">Pending</option>
                          <option value="Purchase">Purchase</option>
                          <option value="OEM">OEM</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Request Status</label>
                        <select
                          value={selectedMR.requestStatus || 'Pending'}
                          onChange={(e) => handleUpdateMR(selectedMR.mrId, { 'Request Status': e.target.value })}
                          disabled={updating}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                        >
                          <option value="Pending">Pending</option>
                          <option value="Approved">Approved</option>
                          <option value="Cancelled">Cancelled</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Required Date</label>
                        <input
                          type="date"
                          value={selectedMR.requiredDate || ''}
                          onChange={(e) => handleUpdateMR(selectedMR.mrId, { 'Required Date': e.target.value })}
                          disabled={updating}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Expected Date</label>
                        <input
                          type="date"
                          value={selectedMR.expectedDate || ''}
                          onChange={(e) => handleUpdateMR(selectedMR.mrId, { 'Expected Date': e.target.value })}
                          disabled={updating}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <label className="block text-xs text-slate-500 mb-1">Remark</label>
                    <textarea
                      value={selectedMR.remark || ''}
                      onChange={(e) => handleUpdateMR(selectedMR.mrId, { 'Remark': e.target.value })}
                      disabled={updating}
                      rows={3}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                    />
                  </div>

                  <div className="border-t border-slate-200 pt-4 text-sm">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-xs text-slate-500">Requested By</p>
                        <p className="font-medium">{selectedMR.requestedBy || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Approved By</p>
                        <p className="font-medium">{selectedMR.approvedBy || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Request Date</p>
                        <p className="font-medium">{selectedMR.requestDate ? formatDisplayDate(selectedMR.requestDate) : '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Created Date</p>
                        <p className="font-medium">{selectedMR.createdDate ? formatDisplayDate(selectedMR.createdDate) : '—'}</p>
                      </div>
                    </div>
                  </div>

                  {selectedMR.procurementType === 'Purchase' && selectedMR.requestStatus !== 'Cancelled' && (selectedMR.shortQty || 0) > 0 && (
                    <div className="border-t border-slate-200 pt-4">
                      <button
                        type="button"
                        onClick={() => handleCreatePO(selectedMR.mrId)}
                        disabled={creatingPO}
                        className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-60"
                      >
                        {creatingPO ? <Loader2 size={16} className="animate-spin" /> : <ShoppingCart size={16} />}
                        {creatingPO ? 'Creating PO...' : 'Create Purchase Order'}
                      </button>
                    </div>
                  )}

                  {selectedMR.procurementType === 'OEM' && selectedMR.requestStatus !== 'Cancelled' && (selectedMR.shortQty || 0) > 0 && (
                    <div className="border-t border-slate-200 pt-4">
                      <button
                        type="button"
                        onClick={() => handleCreateOem(selectedMR.mrId)}
                        disabled={creatingOem}
                        className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700 transition-colors disabled:opacity-60"
                      >
                        {creatingOem ? <Loader2 size={16} className="animate-spin" /> : <Cpu size={16} />}
                        {creatingOem ? 'Creating OEM Order...' : 'Create OEM Order'}
                      </button>
                    </div>
                  )}

                  {poMessage && (
                    <p className={`rounded-lg px-3 py-2 text-xs font-medium ${poMessage.startsWith('Error') ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'}`}>
                      {poMessage}
                    </p>
                  )}

                  {oemMessage && (
                    <p className={`rounded-lg px-3 py-2 text-xs font-medium ${oemMessage.startsWith('Error') ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'}`}>
                      {oemMessage}
                    </p>
                  )}

                  {updateMessage && (
                    <p className={`rounded-lg px-3 py-2 text-xs font-medium ${updateMessage.startsWith('Error') ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'}`}>
                      {updateMessage}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
