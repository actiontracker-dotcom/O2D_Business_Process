'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Eye, Edit, Plus } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS = ['All', 'Draft', 'Approved', 'Ordered', 'Received', 'Completed', 'Cancelled'];

const STATUS_BADGE = {
  Draft: 'bg-slate-100 text-slate-700 ring-slate-300',
  Approved: 'bg-blue-50 text-blue-700 ring-blue-200',
  Ordered: 'bg-amber-50 text-amber-700 ring-amber-200',
  Received: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Completed: 'bg-green-50 text-green-700 ring-green-200',
  Cancelled: 'bg-red-50 text-red-700 ring-red-200',
};

function statusBadgeClass(status) {
  return STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function PurchaseOrdersPageClient() {
  const [purchaseOrders, setPurchaseOrders] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All');
  const [selectedPO, setSelectedPO] = useState(null);
  const [poDetail, setPODetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [formData, setFormData] = useState(null);
  const [itemsFormData, setItemsFormData] = useState([]);

  const loadPurchaseOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/purchase-orders');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load purchase orders');
      setPurchaseOrders(json.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPODetail = useCallback(async (poId) => {
    setDetailLoading(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/purchase-orders/${poId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load purchase order');
      setPODetail(json.data);
      setFormData({
        poStatus: json.data.poStatus || 'Draft',
        supplierName: json.data.supplierName || '',
        supplierId: json.data.supplierId || '',
        expectedDeliveryDate: json.data.expectedDeliveryDate || '',
        paymentTerms: json.data.paymentTerms || '',
        deliveryTerms: json.data.deliveryTerms || '',
        remark: json.data.remark || '',
      });
      setItemsFormData(
        (json.data.items || []).map((item) => ({
          poItemId: item.poItemId,
          purchaseRate: item.purchaseRate || 0,
          gstRate: item.gstRate || 0,
        }))
      );
      setSelectedPO(poId);
    } catch (err) {
      setError(err.message);
      setSelectedPO(null);
      setPODetail(null);
      setFormData(null);
      setItemsFormData([]);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleUpdatePO = useCallback(async (poId, updates) => {
    setUpdating(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/purchase-orders/${poId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      await loadPODetail(poId);
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  }, [loadPODetail]);

  const handleSavePOItem = async (poItemId) => {
    const itemData = itemsFormData.find((i) => i.poItemId === poItemId);
    if (!itemData) return;
    setUpdating(true);
    setUpdateMessage('');
    try {
      const updates = {
        'Purchase Rate': itemData.purchaseRate,
        'GST Rate': itemData.gstRate,
      };
      const res = await fetch(`/api/purchase-orders/${selectedPO}/items`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ poItemId, updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update item');
      setUpdateMessage('Item updated successfully');
      setPODetail((prev) => {
        if (!prev || !prev.items) return prev;
        const updatedItems = prev.items.map((item) => {
          if (item.poItemId !== poItemId) return item;
          const basicAmount = item.orderedQty * itemData.purchaseRate;
          const gstAmount = basicAmount * itemData.gstRate / 100;
          return {
            ...item,
            purchaseRate: itemData.purchaseRate,
            gstRate: itemData.gstRate,
            basicAmount,
            gstAmount,
            totalAmount: basicAmount + gstAmount,
          };
        });
        const totalBasicAmount = updatedItems.reduce((sum, i) => sum + i.basicAmount, 0);
        const gstAmount = updatedItems.reduce((sum, i) => sum + i.gstAmount, 0);
        return { ...prev, items: updatedItems, totalBasicAmount, gstAmount, totalAmount: totalBasicAmount + gstAmount };
      });
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  };

  const closeDetail = useCallback(() => {
    setSelectedPO(null);
    setPODetail(null);
    setFormData(null);
    setItemsFormData([]);
    setUpdateMessage('');
  }, []);

  const handleSavePOHeader = async () => {
    if (!selectedPO || !formData) return;
    setUpdating(true);
    setUpdateMessage('');
    try {
      const updates = {
        'PO Status': formData.poStatus,
        'Supplier Name': formData.supplierName,
        'Supplier ID': formData.supplierId,
        'Expected Delivery Date': formData.expectedDeliveryDate,
        'Payment Terms': formData.paymentTerms,
        'Delivery Terms': formData.deliveryTerms,
        'Remark': formData.remark,
      };
      const res = await fetch(`/api/purchase-orders/${selectedPO}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      setPODetail(prev => ({ ...prev, ...formData }));
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  };

  useEffect(() => {
    loadPurchaseOrders();
  }, [loadPurchaseOrders]);

  const visiblePOs = purchaseOrders?.filter((po) => {
    if (activeTab === 'All') return true;
    return po.poStatus === activeTab;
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
          onClick={loadPurchaseOrders}
          className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50"
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={loadPurchaseOrders} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={7} />
        </div>
      ) : visiblePOs.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title={activeTab === 'All' ? 'No purchase orders yet' : `No ${activeTab} purchase orders`}
            description="Purchase Orders are created from Material Requests with Procurement Type = Purchase."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">PO Number</th>
                <th className="px-4 py-3">Material Request</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">PO Date</th>
                <th className="px-4 py-3">Expected Delivery</th>
                <th className="px-4 py-3 text-right">Total Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visiblePOs.map((po) => (
                <tr key={po.purchaseOrderId} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{po.poNumber}</td>
                  <td className="px-4 py-3 text-slate-600">{po.materialRequestId || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{po.supplierName || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {po.poDate ? formatDisplayDate(po.poDate) : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {po.expectedDeliveryDate ? formatDisplayDate(po.expectedDeliveryDate) : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-800">
                    {formatCurrency(po.totalAmount)}
                  </td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(po.poStatus))}>
                      {po.poStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => loadPODetail(po.purchaseOrderId)}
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
            {formatNumber(visiblePOs.length)} purchase order(s)
          </p>
        </div>
      )}

      {selectedPO && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Purchase Order: {poDetail?.poNumber || selectedPO}</h3>
                <p className="text-sm text-slate-500">Material Request: {poDetail?.materialRequestId || '—'}</p>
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
              ) : poDetail && formData ? (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">PO Status</label>
                      <select
                        value={formData.poStatus}
                        onChange={(e) => setFormData(prev => ({ ...prev, poStatus: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      >
                        <option value="Draft">Draft</option>
                        <option value="Approved">Approved</option>
                        <option value="Ordered">Ordered</option>
                        <option value="Received">Received</option>
                        <option value="Completed">Completed</option>
                        <option value="Cancelled">Cancelled</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Supplier Name</label>
                      <input
                        type="text"
                        value={formData.supplierName}
                        onChange={(e) => setFormData(prev => ({ ...prev, supplierName: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Supplier ID</label>
                      <input
                        type="text"
                        value={formData.supplierId}
                        onChange={(e) => setFormData(prev => ({ ...prev, supplierId: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Expected Delivery Date</label>
                      <input
                        type="date"
                        value={formData.expectedDeliveryDate}
                        onChange={(e) => setFormData(prev => ({ ...prev, expectedDeliveryDate: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Payment Terms</label>
                      <input
                        type="text"
                        value={formData.paymentTerms}
                        onChange={(e) => setFormData(prev => ({ ...prev, paymentTerms: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Delivery Terms</label>
                      <input
                        type="text"
                        value={formData.deliveryTerms}
                        onChange={(e) => setFormData(prev => ({ ...prev, deliveryTerms: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Remark</label>
                      <input
                        type="text"
                        value={formData.remark}
                        onChange={(e) => setFormData(prev => ({ ...prev, remark: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleSavePOHeader}
                      disabled={updating}
                      className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 transition-colors disabled:opacity-60"
                    >
                      Save Changes
                    </button>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Amount Summary</h4>
                    <div className="grid grid-cols-3 gap-4 text-sm">
                      <div className="text-center p-3 bg-slate-50 rounded-lg">
                        <p className="text-xs text-slate-500">Total Basic Amount</p>
                        <p className="text-lg font-bold text-slate-900">{formatCurrency(poDetail.totalBasicAmount)}</p>
                      </div>
                      <div className="text-center p-3 bg-blue-50 rounded-lg">
                        <p className="text-xs text-blue-700">GST Amount</p>
                        <p className="text-lg font-bold text-blue-900">{formatCurrency(poDetail.gstAmount)}</p>
                      </div>
                      <div className="text-center p-3 bg-emerald-50 rounded-lg">
                        <p className="text-xs text-emerald-700">Total Amount</p>
                        <p className="text-lg font-bold text-emerald-900">{formatCurrency(poDetail.totalAmount)}</p>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Items</h4>
                    {poDetail.items && poDetail.items.length > 0 ? (
                      <table className="min-w-full divide-y divide-slate-200 text-sm">
                        <thead>
                          <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                            <th className="px-4 py-3">Part No</th>
                            <th className="px-4 py-3">Description</th>
                            <th className="px-4 py-3 text-right">Ordered Qty</th>
                            <th className="px-4 py-3 text-right">Purchase Rate</th>
                            <th className="px-4 py-3 text-right">GST Rate</th>
                            <th className="px-4 py-3 text-right">Basic Amount</th>
                            <th className="px-4 py-3 text-right">GST Amount</th>
                            <th className="px-4 py-3 text-right">Total Amount</th>
                            <th className="px-4 py-3">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {poDetail.items.map((item) => {
                            const itemLocal = itemsFormData.find((i) => i.poItemId === item.poItemId) || { purchaseRate: 0, gstRate: 0 };
                            return (
                            <tr key={item.poItemId} className="hover:bg-slate-50">
                              <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{item.partNo}</td>
                              <td className="px-4 py-3 text-slate-600 max-w-xs truncate">{item.description || '—'}</td>
                              <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatNumber(item.orderedQty)}</td>
                              <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">
                                <input
                                  type="number"
                                  value={itemLocal.purchaseRate}
                                  onChange={(e) => {
                                    const val = parseFloat(e.target.value) || 0;
                                    setItemsFormData((prev) => prev.map((i) => i.poItemId === item.poItemId ? { ...i, purchaseRate: val } : i));
                                  }}
                                  disabled={updating}
                                  className="w-24 rounded border border-slate-300 px-2 py-1 text-right text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                                />
                              </td>
                              <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">
                                <input
                                  type="number"
                                  value={itemLocal.gstRate}
                                  onChange={(e) => {
                                    const val = parseFloat(e.target.value) || 0;
                                    setItemsFormData((prev) => prev.map((i) => i.poItemId === item.poItemId ? { ...i, gstRate: val } : i));
                                  }}
                                  disabled={updating}
                                  className="w-20 rounded border border-slate-300 px-2 py-1 text-right text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                                />
                              </td>
                              <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatCurrency(item.basicAmount)}</td>
                              <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatCurrency(item.gstAmount)}</td>
                              <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-800">{formatCurrency(item.totalAmount)}</td>
                              <td className="px-4 py-3">
                                <button
                                  type="button"
                                  onClick={() => handleSavePOItem(item.poItemId)}
                                  disabled={updating}
                                  className="flex items-center gap-1 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors disabled:opacity-60"
                                >
                                  <Edit size={12} />
                                  Save
                                </button>
                              </td>
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    ) : (
                      <p className="text-sm text-slate-500">No items found</p>
                    )}
                  </div>

                  <div className="border-t border-slate-200 pt-4 text-sm">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <div>
                        <p className="text-xs text-slate-500">Created By</p>
                        <p className="font-medium">{poDetail.createdBy || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">PO Date</p>
                        <p className="font-medium">{poDetail.poDate ? formatDisplayDate(poDetail.poDate) : '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Approved By</p>
                        <p className="font-medium">{poDetail.approvedBy || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Approval Date</p>
                        <p className="font-medium">{poDetail.approvalDate ? formatDisplayDate(poDetail.approvalDate) : '—'}</p>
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
