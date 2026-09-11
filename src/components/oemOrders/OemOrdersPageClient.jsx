'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Eye } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS = ['All', 'Draft', 'Ordered', 'Received', 'Completed', 'Cancelled'];

const STATUS_BADGE = {
  Draft: 'bg-slate-100 text-slate-700 ring-slate-300',
  Ordered: 'bg-amber-50 text-amber-700 ring-amber-200',
  Received: 'bg-blue-50 text-blue-700 ring-blue-200',
  Completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Cancelled: 'bg-rose-50 text-rose-700 ring-rose-200',
};

function statusBadgeClass(status) {
  return STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function OemOrdersPageClient() {
  const [oemOrders, setOemOrders] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All');
  const [selectedOem, setSelectedOem] = useState(null);
  const [oemDetail, setOemDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [formData, setFormData] = useState(null);

  const loadOemOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/oem-orders');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load OEM orders');
      setOemOrders(json.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadOemDetail = useCallback(async (oemOrderId) => {
    setDetailLoading(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/oem-orders/${oemOrderId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load OEM order');
      setOemDetail(json.data);
      setSelectedOem(oemOrderId);
      setFormData({
        oemStatus: json.data.oemStatus || 'Draft',
        oemName: json.data.oemName || '',
        oemOrderNumber: json.data.oemOrderNumber || '',
        requiredQty: json.data.requiredQty || 0,
        oemRate: json.data.oemRate || 0,
        oemOrderDate: json.data.oemOrderDate || '',
        expectedDate: json.data.expectedDate || '',
        oemInvoiceNo: json.data.oemInvoiceNo || '',
        oemInvoiceDate: json.data.oemInvoiceDate || '',
        materialReceivedDate: json.data.materialReceivedDate || '',
        remark: json.data.remark || '',
      });
    } catch (err) {
      setError(err.message);
      setSelectedOem(null);
      setOemDetail(null);
      setFormData(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleUpdateOem = useCallback(async (oemOrderId, updates) => {
    setUpdating(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/oem-orders/${oemOrderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      await loadOemDetail(oemOrderId);
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  }, [loadOemDetail]);

  const closeDetail = useCallback(() => {
    setSelectedOem(null);
    setOemDetail(null);
    setFormData(null);
    setUpdateMessage('');
  }, []);

  const handleSaveOem = async () => {
    if (!selectedOem || !formData) return;
    setUpdating(true);
    setUpdateMessage('');
    try {
      const updates = {
        'OEM Status': formData.oemStatus,
        'OEM Name': formData.oemName,
        'OEM Order Number': formData.oemOrderNumber,
        'Required Qty': formData.requiredQty,
        'OEM Rate': formData.oemRate,
        'OEM Order Date': formData.oemOrderDate,
        'Expected Date': formData.expectedDate,
        'OEM Invoice No': formData.oemInvoiceNo,
        'OEM Invoice Date': formData.oemInvoiceDate,
        'Material Received Date': formData.materialReceivedDate,
        'Remark': formData.remark,
      };
      const res = await fetch(`/api/oem-orders/${selectedOem}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      setOemDetail(prev => ({ ...prev, ...formData }));
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  };

  useEffect(() => {
    loadOemOrders();
  }, [loadOemOrders]);

  const visibleOemOrders = oemOrders?.filter((oem) => {
    if (activeTab === 'All') return true;
    return oem.oemStatus === activeTab;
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
          onClick={loadOemOrders}
          className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50"
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={loadOemOrders} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={7} />
        </div>
      ) : visibleOemOrders.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title={activeTab === 'All' ? 'No OEM orders yet' : `No ${activeTab} OEM orders`}
            description="OEM Orders are created from Material Requests with Procurement Type = OEM."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">OEM Order No</th>
                <th className="px-4 py-3">OEM Name</th>
                <th className="px-4 py-3">Part No</th>
                <th className="px-4 py-3 text-right">Req Qty</th>
                <th className="px-4 py-3">OEM Order Date</th>
                <th className="px-4 py-3">Expected Date</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleOemOrders.map((oem) => (
                <tr key={oem.oemOrderId} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{oem.oemOrderNumber}</td>
                  <td className="px-4 py-3 text-slate-600">{oem.oemName || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{oem.partNo || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatNumber(oem.requiredQty || 0)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {oem.oemOrderDate ? formatDisplayDate(oem.oemOrderDate) : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {oem.expectedDate ? formatDisplayDate(oem.expectedDate) : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(oem.oemStatus))}>
                      {oem.oemStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => loadOemDetail(oem.oemOrderId)}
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
            {formatNumber(visibleOemOrders.length)} OEM order(s)
          </p>
        </div>
      )}

      {selectedOem && oemDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">OEM Order: {oemDetail.oemOrderNumber}</h3>
                <p className="text-sm text-slate-500">Part: {oemDetail.partNo || '—'}</p>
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
                      <label className="block text-xs text-slate-500 mb-1">OEM Status</label>
                      <select
                        value={formData.oemStatus}
                        onChange={(e) => setFormData(prev => ({ ...prev, oemStatus: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      >
                        <option value="Draft">Draft</option>
                        <option value="Ordered">Ordered</option>
                        <option value="Received">Received</option>
                        <option value="Completed">Completed</option>
                        <option value="Cancelled">Cancelled</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">OEM Name</label>
                      <input
                        type="text"
                        value={formData.oemName}
                        onChange={(e) => setFormData(prev => ({ ...prev, oemName: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">OEM Order Number</label>
                      <input
                        type="text"
                        value={formData.oemOrderNumber}
                        onChange={(e) => setFormData(prev => ({ ...prev, oemOrderNumber: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Required Qty</label>
                      <input
                        type="number"
                        value={formData.requiredQty}
                        onChange={(e) => setFormData(prev => ({ ...prev, requiredQty: parseFloat(e.target.value) || 0 }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">OEM Rate</label>
                      <input
                        type="number"
                        value={formData.oemRate}
                        onChange={(e) => setFormData(prev => ({ ...prev, oemRate: parseFloat(e.target.value) || 0 }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">OEM Order Date</label>
                      <input
                        type="date"
                        value={formData.oemOrderDate}
                        onChange={(e) => setFormData(prev => ({ ...prev, oemOrderDate: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Expected Date</label>
                      <input
                        type="date"
                        value={formData.expectedDate}
                        onChange={(e) => setFormData(prev => ({ ...prev, expectedDate: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">OEM Invoice No</label>
                      <input
                        type="text"
                        value={formData.oemInvoiceNo}
                        onChange={(e) => setFormData(prev => ({ ...prev, oemInvoiceNo: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">OEM Invoice Date</label>
                      <input
                        type="date"
                        value={formData.oemInvoiceDate}
                        onChange={(e) => setFormData(prev => ({ ...prev, oemInvoiceDate: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Material Received Date</label>
                      <input
                        type="date"
                        value={formData.materialReceivedDate}
                        onChange={(e) => setFormData(prev => ({ ...prev, materialReceivedDate: e.target.value }))}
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
                      onClick={handleSaveOem}
                      disabled={updating}
                      className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 transition-colors disabled:opacity-60"
                    >
                      Save Changes
                    </button>
                  </div>

                  <div className="border-t border-slate-200 pt-4 text-sm">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <div>
                        <p className="text-xs text-slate-500">Material Request</p>
                        <p className="font-medium">{oemDetail.materialRequestId || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Order ID</p>
                        <p className="font-medium">{oemDetail.orderId || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Created Date</p>
                        <p className="font-medium">{oemDetail.createdDate ? formatDisplayDate(oemDetail.createdDate) : '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Updated Date</p>
                        <p className="font-medium">{oemDetail.updatedDate ? formatDisplayDate(oemDetail.updatedDate) : '—'}</p>
                      </div>
                    </div>
                  </div>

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
