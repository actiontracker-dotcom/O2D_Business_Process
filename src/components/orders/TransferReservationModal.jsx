'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { X, ArrowRight, AlertCircle, Loader2, CheckCircle2, Search } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

function SearchableOrderSelect({ label, orders, value, onChange, placeholder, disabled, excludeId }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef(null);

  const selectedOrder = orders.find((o) => o.orderId === value);

  const filteredOrders = useMemo(() => {
    let list = orders;
    if (excludeId) {
      list = list.filter((o) => o.orderId !== excludeId);
    }
    if (!searchTerm.trim()) return list;
    const term = searchTerm.toLowerCase();
    return list.filter((o) => {
      const text = [o.orderId, o.customerName, o.orderNumber, o.salesPerson, o.orderStatus]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return text.includes(term);
    });
  }, [orders, excludeId, searchTerm]);

  // Close when clicking outside
  useEffect(() => {
    function handleClickOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">{label}</label>

      {/* Clickable Selection Trigger Box */}
      <div
        onClick={() => !disabled && setIsOpen(!isOpen)}
        className={cn(
          "w-full text-sm rounded-lg border px-3 py-2 bg-white dark:bg-slate-800 dark:border-slate-700 flex items-center justify-between cursor-pointer transition select-none",
          isOpen ? "border-blue-500 ring-2 ring-blue-500/20" : "border-slate-300 hover:border-slate-400 dark:border-slate-700 dark:hover:border-slate-600",
          disabled && "bg-slate-100 dark:bg-slate-900 cursor-not-allowed opacity-60"
        )}
      >
        <span className={selectedOrder ? "text-slate-900 dark:text-slate-100 font-medium truncate" : "text-slate-400 dark:text-slate-500 truncate"}>
          {selectedOrder
            ? `${selectedOrder.orderId} - ${selectedOrder.customerName || 'Customer'} (${selectedOrder.orderStatus})`
            : placeholder}
        </span>
        <Search className="w-4 h-4 text-slate-400 shrink-0 ml-2" />
      </div>

      {/* Floating Dropdown with Search Box */}
      {isOpen && !disabled && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden">
          <div className="p-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/80 flex items-center gap-2">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              autoFocus
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search Order ID, Customer, PO..."
              className="w-full text-xs bg-transparent focus:outline-none text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 text-xs"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {filteredOrders.length === 0 ? (
              <div className="p-3 text-xs text-slate-500 dark:text-slate-400 text-center">No orders match search</div>
            ) : (
              filteredOrders.map((o) => (
                <div
                  key={o.orderId}
                  onClick={() => {
                    onChange(o.orderId);
                    setIsOpen(false);
                    setSearchTerm('');
                  }}
                  className={cn(
                    "px-3 py-2 text-xs cursor-pointer transition hover:bg-blue-50/80 dark:hover:bg-slate-800",
                    o.orderId === value && "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 font-semibold"
                  )}
                >
                  <div className="font-medium text-slate-800 dark:text-slate-200 truncate">{o.orderId} — {o.customerName || 'Customer'}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
                    <span>Status: <strong className="font-medium text-slate-700 dark:text-slate-300">{o.orderStatus}</strong></span>
                    {o.orderDate && <span>• Date: {o.orderDate}</span>}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function TransferReservationModal({
  isOpen,
  onClose,
  onSuccess,
  initialSourceId = '',
  initialDestId = '',
  initialPartNo = '',
}) {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [orders, setOrders] = useState([]);
  const [selectedSourceId, setSelectedSourceId] = useState(initialSourceId || '');
  const [selectedDestId, setSelectedDestId] = useState(initialDestId || '');
  const [selectedPartNo, setSelectedPartNo] = useState(initialPartNo || '');
  const [transferQty, setTransferQty] = useState('');
  const [reason, setReason] = useState('');

  const [sourceDetail, setSourceDetail] = useState(null);
  const [destDetail, setDestDetail] = useState(null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  // Load orders list when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setSuccessMsg('');
    setSelectedSourceId(initialSourceId || '');
    setSelectedDestId(initialDestId || '');
    setSelectedPartNo(initialPartNo || '');
    setTransferQty('');
    setReason('');
    setSourceDetail(null);
    setDestDetail(null);

    async function loadOrdersList() {
      setLoading(true);
      try {
        const res = await fetch('/api/orders?limit=100&status=any');
        const json = await res.json();
        if (res.ok && json.data) {
          setOrders(json.data);
        } else {
          setError(json.error || 'Failed to load orders list');
        }
      } catch (err) {
        setError(err.message || 'Failed to fetch orders');
      } finally {
        setLoading(false);
      }
    }
    loadOrdersList();
  }, [isOpen, initialSourceId, initialDestId, initialPartNo]);

  // Load Source Order Details when source ID changes
  useEffect(() => {
    if (!selectedSourceId) {
      setSourceDetail(null);
      return;
    }
    async function fetchSource() {
      setLoadingDetails(true);
      try {
        const res = await fetch(`/api/orders/${selectedSourceId}`);
        const json = await res.json();
        if (res.ok) {
          setSourceDetail(json.data);
        }
      } catch (_) {
        setSourceDetail(null);
      } finally {
        setLoadingDetails(false);
      }
    }
    fetchSource();
  }, [selectedSourceId]);

  // Load Dest Order Details when dest ID changes
  useEffect(() => {
    if (!selectedDestId) {
      setDestDetail(null);
      return;
    }
    async function fetchDest() {
      setLoadingDetails(true);
      try {
        const res = await fetch(`/api/orders/${selectedDestId}`);
        const json = await res.json();
        if (res.ok) {
          setDestDetail(json.data);
        }
      } catch (_) {
        setDestDetail(null);
      } finally {
        setLoadingDetails(false);
      }
    }
    fetchDest();
  }, [selectedDestId]);

  // Compute available parts that can be transferred
  const transferableParts = useMemo(() => {
    if (!sourceDetail || !destDetail) return [];
    const sourceItems = sourceDetail.items || [];
    const destItems = destDetail.items || [];

    const result = [];
    for (const sItem of sourceItems) {
      const partKey = (sItem.partNo || '').trim().toLowerCase();
      if (!partKey) continue;
      const sReserved = Number(sItem.reservedQty) || 0;
      if (sReserved <= 0) continue;

      const dItem = destItems.find((i) => (i.partNo || '').trim().toLowerCase() === partKey);
      if (!dItem) continue;

      const dShort = Number(dItem.shortQty) || 0;
      if (dShort <= 0) continue;

      result.push({
        partNo: sItem.partNo,
        description: sItem.description,
        sourceReserved: sReserved,
        sourceShort: Number(sItem.shortQty) || 0,
        destReserved: Number(dItem.reservedQty) || 0,
        destShort: dShort,
        maxTransfer: Math.min(sReserved, dShort),
      });
    }
    return result;
  }, [sourceDetail, destDetail]);

  const activePartMeta = useMemo(() => {
    if (!selectedPartNo) return null;
    return transferableParts.find((p) => (p.partNo || '').toLowerCase() === selectedPartNo.toLowerCase());
  }, [selectedPartNo, transferableParts]);

  if (!isOpen) return null;

  async function handleTransferSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const qtyNum = Number(transferQty);
    if (!selectedSourceId || !selectedDestId || !selectedPartNo || !qtyNum || qtyNum <= 0) {
      setError('Please select Source Order, Destination Order, Part Number and valid Quantity.');
      return;
    }

    if (activePartMeta && qtyNum > activePartMeta.maxTransfer) {
      setError(`Maximum transferable quantity for ${selectedPartNo} is ${activePartMeta.maxTransfer}.`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/orders/transfer-reservation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceOrderId: selectedSourceId,
          destOrderId: selectedDestId,
          partNo: selectedPartNo,
          transferQty: qtyNum,
          reason,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to transfer reservation.');
      }

      setSuccessMsg(json.message || 'Stock reservation transferred successfully!');
      if (onSuccess) onSuccess();
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err) {
      setError(err.message || 'Error occurred during transfer');
    } finally {
      setSubmitting(false);
    }
  }

  const numQty = Number(transferQty) || 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm dark:bg-black/75 p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-xl w-full max-w-2xl border border-slate-200 dark:border-slate-800 my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 rounded-t-xl">
          <div>
            <h3 className="font-semibold text-slate-800 dark:text-slate-100 text-lg">Transfer Reserved Stock (Admin Only)</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Transfer reserved stock from one active order to satisfy shortage in another.</p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/50 dark:hover:bg-slate-800 transition">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleTransferSubmit} className="p-6 space-y-5">
          {error && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-700 dark:bg-rose-950/60 dark:border-rose-800 dark:text-rose-400 rounded-lg text-sm flex items-start gap-2.5">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-700 dark:bg-emerald-950/60 dark:border-emerald-800 dark:text-emerald-400 rounded-lg text-sm flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 gap-2">
              <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
              <span className="text-sm">Loading orders list...</span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Searchable Source Order Selection */}
                <SearchableOrderSelect
                  label="Source Order (Releasing Stock)"
                  orders={orders}
                  value={selectedSourceId}
                  onChange={(id) => {
                    setSelectedSourceId(id);
                    setSelectedPartNo('');
                  }}
                  placeholder="Search Source Order..."
                />

                {/* Searchable Destination Order Selection */}
                <SearchableOrderSelect
                  label="Destination Order (Receiving Stock)"
                  orders={orders}
                  value={selectedDestId}
                  onChange={(id) => {
                    setSelectedDestId(id);
                    setSelectedPartNo('');
                  }}
                  placeholder="Search Destination Order..."
                  excludeId={selectedSourceId}
                />
              </div>

              {loadingDetails && (
                <div className="py-4 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  <span>Loading order item details...</span>
                </div>
              )}

              {/* Part No Selection */}
              {selectedSourceId && selectedDestId && !loadingDetails && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Part / Item Model to Transfer</label>
                  {transferableParts.length === 0 ? (
                    <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 p-2.5 rounded-lg border border-amber-200 dark:border-amber-800">
                      No common items found where Source Order has reserved stock AND Destination Order has a shortage.
                    </p>
                  ) : (
                    <select
                      value={selectedPartNo}
                      onChange={(e) => {
                        setSelectedPartNo(e.target.value);
                        const match = transferableParts.find((p) => p.partNo.toLowerCase() === e.target.value.toLowerCase());
                        if (match) setTransferQty(String(match.maxTransfer));
                      }}
                      className="w-full text-sm rounded-lg border border-slate-300 bg-white text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      required
                    >
                      <option value="">Select Part No...</option>
                      {transferableParts.map((p) => (
                        <option key={p.partNo} value={p.partNo}>
                          {p.partNo} - {p.description || 'Item'} (Available to transfer: {p.maxTransfer})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {/* Transfer Preview Panel */}
              {activePartMeta && (
                <div className="p-4 bg-slate-50 border border-slate-200 dark:bg-slate-800/60 dark:border-slate-700 rounded-lg space-y-3">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Transfer Impact Preview</div>
                  <div className="grid grid-cols-2 gap-4 text-xs">
                    <div className="bg-white dark:bg-slate-900 p-3 rounded border border-slate-200 dark:border-slate-700">
                      <div className="font-semibold text-slate-800 dark:text-slate-200 mb-1">Source ({selectedSourceId})</div>
                      <div className="text-slate-600 dark:text-slate-400">Current Reserved: <span className="font-medium text-slate-800 dark:text-slate-200">{activePartMeta.sourceReserved}</span></div>
                      <div className="text-slate-600 dark:text-slate-400">Current Shortage: <span className="font-medium text-slate-800 dark:text-slate-200">{activePartMeta.sourceShort}</span></div>
                      <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 font-medium text-blue-700 dark:text-blue-400">
                        New Reserved: {Math.max(0, activePartMeta.sourceReserved - numQty)}
                      </div>
                      <div className="text-amber-700 dark:text-amber-400 font-medium">
                        New Shortage: {activePartMeta.sourceShort + numQty}
                      </div>
                    </div>

                    <div className="bg-white dark:bg-slate-900 p-3 rounded border border-slate-200 dark:border-slate-700">
                      <div className="font-semibold text-slate-800 dark:text-slate-200 mb-1">Destination ({selectedDestId})</div>
                      <div className="text-slate-600 dark:text-slate-400">Current Reserved: <span className="font-medium text-slate-800 dark:text-slate-200">{activePartMeta.destReserved}</span></div>
                      <div className="text-slate-600 dark:text-slate-400">Current Shortage: <span className="font-medium text-slate-800 dark:text-slate-200">{activePartMeta.destShort}</span></div>
                      <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 font-medium text-emerald-700 dark:text-emerald-400">
                        New Reserved: {activePartMeta.destReserved + numQty}
                      </div>
                      <div className="text-emerald-700 dark:text-emerald-400 font-medium">
                        New Shortage: {Math.max(0, activePartMeta.destShort - numQty)}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Quantity & Reason */}
              {activePartMeta && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Transfer Quantity</label>
                    <input
                      type="number"
                      min="1"
                      max={activePartMeta.maxTransfer}
                      value={transferQty}
                      onChange={(e) => setTransferQty(e.target.value)}
                      className="w-full text-sm rounded-lg border border-slate-300 bg-white text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      required
                    />
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 block">Max allowed: {activePartMeta.maxTransfer}</span>
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Reason / Remarks</label>
                    <input
                      type="text"
                      placeholder="e.g., Priority customer request or urgent delivery"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="w-full text-sm rounded-lg border border-slate-300 bg-white text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition"
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !selectedPartNo || !transferQty || Number(transferQty) <= 0}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition flex items-center gap-1.5"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Transferring...</span>
                    </>
                  ) : (
                    <span>Confirm Transfer</span>
                  )}
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
