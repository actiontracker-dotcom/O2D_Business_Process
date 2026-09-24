'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, Loader2, Eye, ShoppingCart } from 'lucide-react';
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

const FULFILLMENT_BADGE = {
  'Full Stock': 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'Partial Stock': 'bg-amber-50 text-amber-700 ring-amber-200',
  'Material Required': 'bg-rose-50 text-rose-700 ring-rose-200',
  Pending: 'bg-slate-50 text-slate-600 ring-slate-200',
};

function mrStatusBadgeClass(status) {
  return MR_STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

function fulfillmentBadgeClass(type) {
  return FULFILLMENT_BADGE[type] || 'bg-slate-50 text-slate-600 ring-slate-200';
}

/** Coerces stored date values into YYYY-MM-DD for <input type="date">. */
function toDateInputValue(value) {
  return value && /^\d{4}-\d{2}-\d{2}/.test(String(value)) ? String(value).slice(0, 10) : '';
}

function isValidDateInput(value) {
  return value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Read-only date display: ISO -> "19 Sep 2026", otherwise raw text, else —. */
function displayDate(value) {
  if (!value) return '—';
  const iso = formatDisplayDate(value);
  return iso === '—' ? String(value) : iso;
}

/** Read-only label/value block used by the View detail card. */
function ViewField({ label, value, multiline }) {
  return (
    <div>
      <p className="text-xs text-slate-500 mb-1">{label}</p>
      <p className={cn(
        'rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700 ring-1 ring-inset ring-slate-200',
        multiline ? 'whitespace-pre-wrap min-h-[4.5rem]' : 'min-h-[2.5rem]'
      )}>
        {value || '—'}
      </p>
    </div>
  );
}

export default function MaterialRequestsPageClient() {
  const [materialRequests, setMaterialRequests] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All');
  const [selectedMR, setSelectedMR] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [creatingPO, setCreatingPO] = useState(false);
  const [poMessage, setPOMessage] = useState('');
  const [formData, setFormData] = useState(null);
  // 'view' = read-only detail card; 'edit' = existing editable MR form.
  const [modalMode, setModalMode] = useState('view');
  // Right-click context menu state ({ mrId, x, y }) — MR rows only.
  const [contextMenu, setContextMenu] = useState(null);
  const contextMenuRef = useRef(null);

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

  const loadMRDetail = useCallback(async (mrId, mode = 'view') => {
    setModalMode(mode);
    setDetailLoading(true);
    setUpdateMessage('');
    setDetailError('');
    try {
      const res = await fetch(`/api/material-requests/${mrId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load material request');
      setSelectedMR(json.data);
      setFormData({
        requiredByDate: toDateInputValue(json.data.requiredByDate),
        adminRemark: json.data.adminRemark || '',
        arrangingFrom: json.data.arrangingFrom || '',
        arrangementOrderNumber: json.data.arrangementOrderNumber || '',
        arrangementOrderDate: toDateInputValue(json.data.arrangementOrderDate),
        deliveryUnder: json.data.deliveryUnder || '',
        trackingId: json.data.trackingId || '',
        estimatedTimeArrival: json.data.estimatedTimeArrival || '',
      });
    } catch (err) {
      setSelectedMR({ mrId });
      setFormData(null);
      setDetailError(err.message);
    } finally {
      setDetailLoading(false);
    }
  }, []);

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

  const closeDetail = useCallback(() => {
    setSelectedMR(null);
    setFormData(null);
    setModalMode('view');
    setUpdateMessage('');
    setPOMessage('');
    setDetailError('');
  }, []);

  // Right-click context menu — scoped to MR rows only. Closes on Escape,
  // on any click outside the menu, and after choosing an action.
  const openContextMenu = useCallback((event, mrId) => {
    event.preventDefault();
    event.stopPropagation();
    const MENU_WIDTH = 150;
    const MENU_HEIGHT = 44;
    const PAD = 8;
    const x = Math.min(event.clientX, window.innerWidth - MENU_WIDTH - PAD);
    const y = Math.min(event.clientY, window.innerHeight - MENU_HEIGHT - PAD);
    setContextMenu({ mrId, x: Math.max(PAD, x), y: Math.max(PAD, y) });
  }, []);

  useEffect(() => {
    if (!contextMenu) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    const onMouseDown = (e) => {
      if (contextMenuRef.current && contextMenuRef.current.contains(e.target)) return;
      setContextMenu(null);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [contextMenu]);

  // Single explicit save — no API calls while typing, no refetch while typing.
  // Saves once on Submit, marks the MR form completed, returns to the list.
  const handleSaveMR = useCallback(async () => {
    if (updating || !selectedMR || !formData || !selectedMR.mrId) return;

    if (!isValidDateInput(formData.requiredByDate) || !isValidDateInput(formData.arrangementOrderDate)) {
      setUpdateMessage('Error: Invalid date value.');
      return;
    }

    setUpdating(true);
    setUpdateMessage('');
    try {
      const updates = {
        'Required By Date': formData.requiredByDate,
        'Admin Remark': formData.adminRemark,
        'Arranging From': formData.arrangingFrom,
        'Arrangement Order Number': formData.arrangementOrderNumber,
        'Arrangement Order Date': formData.arrangementOrderDate,
        'Delivery Under': formData.deliveryUnder,
        'Tracking ID': formData.trackingId,
        'Estimated Time Arrival': formData.estimatedTimeArrival,
        // Persisted form-completion flag (drives red/green View) — not an approval.
        'Details Completed': 'Yes',
      };
      const res = await fetch(`/api/material-requests/${selectedMR.mrId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      // Success: refresh the list (View turns green) and return to it.
      await loadMaterialRequests();
      closeDetail();
    } catch (err) {
      // Form data is preserved in local state — nothing is lost on failure.
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  }, [selectedMR, formData, updating, loadMaterialRequests, closeDetail]);

  useEffect(() => {
    loadMaterialRequests();
  }, [loadMaterialRequests]);

  // Support /orders/material-requests?mr=MR-ID — auto-open that MR.
  // The deep link comes from Create MR / View MR on Orders and keeps its
  // existing behaviour: it opens the editable MR form directly.
  useEffect(() => {
    try {
      const mrId = new URLSearchParams(window.location.search).get('mr');
      if (mrId) loadMRDetail(mrId, 'edit');
    } catch (_) { /* ignore */ }
  }, [loadMRDetail]);

  const visibleMRs = useMemo(() => {
    if (!materialRequests) return [];
    if (activeTab === 'All') return materialRequests;
    return materialRequests.filter((mr) => (mr.status || '').toLowerCase() === activeTab.toLowerCase());
  }, [materialRequests, activeTab]);

  const mrItems = selectedMR?.items || [];
  const itemTotals = mrItems.reduce(
    (acc, item) => ({
      required: acc.required + (item.requiredQty || 0),
      available: acc.available + (item.availableQty || 0),
      reserved: acc.reserved + (item.reservedQty || 0),
      short: acc.short + (item.shortQty || 0),
    }),
    { required: 0, available: 0, reserved: 0, short: 0 }
  );
  // Legacy part-level MRs keep their PO action; order-level MRs use Arrangement Details.
  const canCreatePO = selectedMR &&
    selectedMR.status !== 'Cancelled' &&
    !!selectedMR.partNo &&
    (selectedMR.shortQty || 0) > 0;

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
          <TableSkeleton rows={8} cols={7} />
        </div>
      ) : visibleMRs.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title={activeTab === 'All' ? 'No material requests yet' : `No ${activeTab} material requests`}
            description="One Material Request is created per Order from the Material Required stage."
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
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Request Date</th>
                <th className="px-4 py-3">Requested By</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleMRs.map((mr) => (
                <tr
                  key={mr.mrId}
                  className="hover:bg-slate-50"
                  onContextMenu={(e) => openContextMenu(e, mr.mrId)}
                >
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{mr.mrId}</td>
                  <td className="px-4 py-3 text-slate-700">{mr.orderId || '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{mr.customerName || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', mrStatusBadgeClass(mr.status))}>
                      {mr.status}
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
                        onClick={() => loadMRDetail(mr.mrId, 'view')}
                        className={cn(
                          'flex items-center gap-1 px-2 py-1 text-xs rounded ring-1 ring-inset transition-colors',
                          mr.detailsCompleted
                            ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 font-medium hover:bg-emerald-100 hover:text-emerald-900'
                            : 'bg-rose-50 text-rose-700 ring-rose-200 font-semibold hover:bg-rose-100 hover:text-rose-900'
                        )}
                        title={mr.detailsCompleted
                          ? 'View MR details — form completed'
                          : 'View MR details — form incomplete. Right-click the row and choose Edit MR to complete it.'}
                      >
                        <Eye size={14} />
                        <span>View</span>
                      </button>
                      {mr.status !== 'Cancelled' && (mr.shortQty || 0) > 0 && !!mr.partNo && (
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
          <div className="bg-white rounded-xl shadow-xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Material Request: {selectedMR.mrId}</h3>
                {selectedMR.orderId && <p className="text-sm text-slate-500">Order: {selectedMR.orderId}</p>}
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
              ) : detailError && !formData ? (
                <div className="space-y-3">
                  <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-200">
                    {detailError}
                  </p>
                  <button
                    type="button"
                    onClick={() => loadMRDetail(selectedMR.mrId, modalMode)}
                    className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 transition-colors"
                  >
                    Retry
                  </button>
                </div>
              ) : formData ? (
                <div className="space-y-4">
                  {/* Incomplete indicator — viewing NEVER marks the MR completed */}
                  {modalMode === 'view' && !selectedMR.detailsCompleted && (
                    <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-200">
                      Material Request details incomplete — right-click the MR row and choose Edit MR to complete it.
                    </p>
                  )}
                  {/* Customer / Order Details */}
                  <div>
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Customer / Order Details</h4>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                      <div>
                        <p className="text-xs text-slate-500">Customer</p>
                        <p className="font-medium">{selectedMR.customerName || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Order Number</p>
                        <p className="font-medium">{selectedMR.orderId || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Order Date</p>
                        <p className="font-medium">
                          {selectedMR.order?.orderDate ? formatDisplayDate(selectedMR.order.orderDate) : '—'}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Material / Part Details — rows derived live from Order Items */}
                  <div className="border-t border-slate-200 pt-4">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Material / Part Details</h4>
                    {mrItems.length === 0 ? (
                      <EmptyState
                        title="No order items"
                        description="No Order Items were found for this Material Request's order."
                      />
                    ) : (
                      <div className="overflow-x-auto rounded-lg ring-1 ring-inset ring-slate-200">
                        <table className="min-w-full divide-y divide-slate-200 text-xs sm:text-sm">
                          <thead>
                            <tr className="bg-slate-50 text-left text-[10px] sm:text-xs font-medium uppercase tracking-wide text-slate-500">
                              <th className="px-3 py-2.5">Part No</th>
                              <th className="px-3 py-2.5">Description</th>
                              <th className="px-3 py-2.5 text-right">Required</th>
                              <th className="px-3 py-2.5 text-right">Available</th>
                              <th className="px-3 py-2.5 text-right">Reserved</th>
                              <th className="px-3 py-2.5 text-right">Short / MR Qty</th>
                              <th className="px-3 py-2.5">Fulfillment Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white">
                            {mrItems.map((item) => (
                              <tr key={item.orderItemId || item.partNo} className="hover:bg-slate-50">
                                <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-800">{item.partNo || '—'}</td>
                                <td className="px-3 py-2.5 text-slate-600 max-w-[16rem] truncate" title={item.description || ''}>
                                  {item.description || '—'}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-right text-slate-700">{formatNumber(item.requiredQty || 0)}</td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-right text-slate-700">{formatNumber(item.availableQty || 0)}</td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-right text-blue-700 font-medium">{formatNumber(item.reservedQty || 0)}</td>
                                <td
                                  className="whitespace-nowrap px-3 py-2.5 text-right font-medium"
                                  style={{ color: (item.shortQty || 0) > 0 ? '#b91c1c' : '#166534' }}
                                >
                                  {formatNumber(item.shortQty || 0)}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] sm:text-[11px] font-medium ring-1 ring-inset', fulfillmentBadgeClass(item.fulfillmentType))}>
                                    {item.fulfillmentType || item.itemStatus || 'Pending'}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr className="bg-slate-50 text-[10px] sm:text-xs font-semibold text-slate-700">
                              <td className="px-3 py-2.5" colSpan={2}>Total ({formatNumber(mrItems.length)} item{mrItems.length === 1 ? '' : 's'})</td>
                              <td className="px-3 py-2.5 text-right">{formatNumber(itemTotals.required)}</td>
                              <td className="px-3 py-2.5 text-right">{formatNumber(itemTotals.available)}</td>
                              <td className="px-3 py-2.5 text-right">{formatNumber(itemTotals.reserved)}</td>
                              <td className="px-3 py-2.5 text-right text-rose-700">{formatNumber(itemTotals.short)}</td>
                              <td className="px-3 py-2.5" />
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Status & Dates */}
                  <div className="border-t border-slate-200 pt-4">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Status &amp; Dates</h4>
                    {modalMode === 'edit' ? (
                      <>
                        <div className="max-w-xs">
                          <label className="block text-xs text-slate-500 mb-1">Required Date</label>
                          <input
                            type="date"
                            value={formData.requiredByDate}
                            onChange={(e) => setFormData(prev => ({ ...prev, requiredByDate: e.target.value }))}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                        <div className="mt-4">
                          <label className="block text-xs text-slate-500 mb-1">Remark</label>
                          <textarea
                            value={formData.adminRemark}
                            onChange={(e) => setFormData(prev => ({ ...prev, adminRemark: e.target.value }))}
                            rows={3}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                      </>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                        <ViewField label="Required Date" value={displayDate(selectedMR.requiredByDate)} />
                        <ViewField label="Remark" value={selectedMR.adminRemark} multiline />
                      </div>
                    )}
                  </div>

                  {/* Delivery Details */}
                  <div className="border-t border-slate-200 pt-4">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Delivery Details</h4>
                    {modalMode === 'edit' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Delivery Under</label>
                          <input
                            type="text"
                            value={formData.deliveryUnder}
                            onChange={(e) => setFormData(prev => ({ ...prev, deliveryUnder: e.target.value }))}
                            placeholder="Carrier / transporter name"
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Tracking ID</label>
                          <input
                            type="text"
                            value={formData.trackingId}
                            onChange={(e) => setFormData(prev => ({ ...prev, trackingId: e.target.value }))}
                            placeholder="Tracking / consignment number"
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Estimated Time Arrival</label>
                          <input
                            type="text"
                            value={formData.estimatedTimeArrival}
                            onChange={(e) => setFormData(prev => ({ ...prev, estimatedTimeArrival: e.target.value }))}
                            placeholder="e.g. 25-Sep-2026"
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                        <ViewField label="Delivery Under" value={selectedMR.deliveryUnder} />
                        <ViewField label="Tracking ID" value={selectedMR.trackingId} />
                        <ViewField label="Estimated Time Arrival" value={selectedMR.estimatedTimeArrival} />
                      </div>
                    )}
                  </div>

                  {/* Arrangement Details */}
                  <div className="border-t border-slate-200 pt-4">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Arrangement Details</h4>
                    {modalMode === 'edit' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                        <div className="sm:col-span-1">
                          <label className="block text-xs text-slate-500 mb-1">Arranging From</label>
                          <input
                            type="text"
                            value={formData.arrangingFrom}
                            onChange={(e) => setFormData(prev => ({ ...prev, arrangingFrom: e.target.value }))}
                            placeholder="Company / supplier name"
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Order Number</label>
                          <input
                            type="text"
                            value={formData.arrangementOrderNumber}
                            onChange={(e) => setFormData(prev => ({ ...prev, arrangementOrderNumber: e.target.value }))}
                            placeholder="e.g. PO-2026-0098"
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Order Date</label>
                          <input
                            type="date"
                            value={formData.arrangementOrderDate}
                            onChange={(e) => setFormData(prev => ({ ...prev, arrangementOrderDate: e.target.value }))}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                        <ViewField label="Arranging From" value={selectedMR.arrangingFrom} />
                        <ViewField label="Order Number" value={selectedMR.arrangementOrderNumber} />
                        <ViewField label="Order Date" value={displayDate(selectedMR.arrangementOrderDate)} />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                    <div className="grid grid-cols-2 gap-4 text-sm text-slate-600">
                      <div>
                        <p className="text-xs text-slate-500">Requested By</p>
                        <p className="font-medium">{selectedMR.requestedBy || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Request Date</p>
                        <p className="font-medium">{displayDate(selectedMR.requestDate)}</p>
                      </div>
                    </div>
                    {modalMode === 'edit' && (
                      <button
                        type="button"
                        onClick={handleSaveMR}
                        disabled={updating}
                        className="rounded-lg bg-navy-900 px-5 py-2 text-sm font-medium text-white hover:bg-navy-800 transition-colors disabled:opacity-60"
                      >
                        {updating ? 'Saving...' : 'Submit'}
                      </button>
                    )}
                  </div>

                  {canCreatePO && (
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
                      <p className="mt-1.5 text-[11px] text-slate-400">Legacy part-level Material Requests only.</p>
                    </div>
                  )}

                  {poMessage && (
                    <p className={`rounded-lg px-3 py-2 text-xs font-medium ${poMessage.startsWith('Error') ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'}`}>
                      {poMessage}
                    </p>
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

      {/* Right-click context menu on MR rows — Edit only, never shown in the Actions column */}
      {contextMenu && createPortal(
        <div
          ref={contextMenuRef}
          role="menu"
          className="fixed z-[60] min-w-[9rem] rounded-lg border border-slate-200 bg-white py-1 shadow-xl"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const mrId = contextMenu.mrId;
              setContextMenu(null);
              loadMRDetail(mrId, 'edit');
            }}
            className="flex w-full items-center px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100"
          >
            Edit MR
          </button>
        </div>,
        document.body
      )}
    </div>
  );
}
