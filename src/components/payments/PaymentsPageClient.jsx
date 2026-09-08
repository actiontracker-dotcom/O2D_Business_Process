'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Eye } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS = ['All', 'Pending', 'Verified', 'Cleared', 'Rejected'];

const STATUS_BADGE = {
  Pending: 'bg-amber-50 text-amber-700 ring-amber-200',
  Verified: 'bg-blue-50 text-blue-700 ring-blue-200',
  Cleared: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Rejected: 'bg-rose-50 text-rose-700 ring-rose-200',
};

function statusBadgeClass(status) {
  return STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function PaymentsPageClient() {
  const [payments, setPayments] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All');
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [paymentDetail, setPaymentDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');

  const loadPayments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/payments');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load payments');
      setPayments(json.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPaymentDetail = useCallback(async (paymentId) => {
    setDetailLoading(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/payments/${paymentId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load payment');
      setPaymentDetail(json.data);
      setSelectedPayment(paymentId);
    } catch (err) {
      setError(err.message);
      setSelectedPayment(null);
      setPaymentDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleUpdatePayment = useCallback(async (paymentId, updates) => {
    setUpdating(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/payments/${paymentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      await loadPaymentDetail(paymentId);
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  }, [loadPaymentDetail]);

  const closeDetail = useCallback(() => {
    setSelectedPayment(null);
    setPaymentDetail(null);
    setUpdateMessage('');
  }, []);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  const visiblePayments = payments?.filter((p) => {
    if (activeTab === 'All') return true;
    return p.paymentStatus === activeTab;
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
          onClick={loadPayments}
          className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50"
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={loadPayments} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={7} />
        </div>
      ) : visiblePayments.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title={activeTab === 'All' ? 'No payments yet' : `No ${activeTab} payments`}
            description="Payments are recorded against Invoices from the Invoice detail page."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Payment ID</th>
                <th className="px-4 py-3">Invoice ID</th>
                <th className="px-4 py-3">Payment Date</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visiblePayments.map((p) => (
                <tr key={p.paymentId} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{p.paymentId}</td>
                  <td className="px-4 py-3 text-slate-600">{p.invoiceId || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {p.paymentDate ? formatDisplayDate(p.paymentDate) : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-800">{formatCurrency(p.paymentAmount)}</td>
                  <td className="px-4 py-3 text-slate-600">{p.paymentMode || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(p.paymentStatus))}>
                      {p.paymentStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => loadPaymentDetail(p.paymentId)}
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
            {formatNumber(visiblePayments.length)} payment(s)
          </p>
        </div>
      )}

      {selectedPayment && paymentDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Payment: {paymentDetail.paymentId}</h3>
                <p className="text-sm text-slate-500">Invoice: {paymentDetail.invoiceId || '—'}</p>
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
                <div className="space-y-6">
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Payment Status</label>
                      <select
                        value={paymentDetail.paymentStatus}
                        onChange={(e) => handleUpdatePayment(selectedPayment, { 'Payment Status': e.target.value })}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      >
                        <option value="Pending">Pending</option>
                        <option value="Verified">Verified</option>
                        <option value="Cleared">Cleared</option>
                        <option value="Rejected">Rejected</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Payment Amount</label>
                      <input
                        type="number"
                        value={paymentDetail.paymentAmount || 0}
                        onChange={(e) => handleUpdatePayment(selectedPayment, { 'Payment Amount': parseFloat(e.target.value) || 0 })}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Payment Date</label>
                      <input
                        type="date"
                        value={paymentDetail.paymentDate || ''}
                        onChange={(e) => handleUpdatePayment(selectedPayment, { 'Payment Date': e.target.value })}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Payment Mode</label>
                      <select
                        value={paymentDetail.paymentMode || ''}
                        onChange={(e) => handleUpdatePayment(selectedPayment, { 'Payment Mode': e.target.value })}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      >
                        <option value="">Select...</option>
                        <option value="Cash">Cash</option>
                        <option value="Cheque">Cheque</option>
                        <option value="NEFT">NEFT</option>
                        <option value="RTGS">RTGS</option>
                        <option value="UPI">UPI</option>
                        <option value="Card">Card</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Transaction Reference</label>
                      <input
                        type="text"
                        value={paymentDetail.transactionReference || ''}
                        onChange={(e) => handleUpdatePayment(selectedPayment, { 'Transaction Reference': e.target.value })}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Bank</label>
                      <input
                        type="text"
                        value={paymentDetail.bank || ''}
                        onChange={(e) => handleUpdatePayment(selectedPayment, { 'Bank': e.target.value })}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-2 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Verified By</label>
                      <input
                        type="text"
                        value={paymentDetail.verifiedBy || ''}
                        onChange={(e) => handleUpdatePayment(selectedPayment, { 'Verified By': e.target.value })}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Verification Date</label>
                      <input
                        type="date"
                        value={paymentDetail.verificationDate || ''}
                        onChange={(e) => handleUpdatePayment(selectedPayment, { 'Verification Date': e.target.value })}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <label className="block text-xs text-slate-500 mb-1">Remark</label>
                    <textarea
                      value={paymentDetail.remark || ''}
                      onChange={(e) => handleUpdatePayment(selectedPayment, { 'Remark': e.target.value })}
                      disabled={updating}
                      rows={3}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                    />
                  </div>

                  <div className="border-t border-slate-200 pt-4 text-sm">
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                      <div>
                        <p className="text-xs text-slate-500">Invoice Amount</p>
                        <p className="font-medium">{formatCurrency(paymentDetail.invoiceAmount)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Order ID</p>
                        <p className="font-medium">{paymentDetail.orderId || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Created Date</p>
                        <p className="font-medium">{paymentDetail.createdDate ? formatDisplayDate(paymentDetail.createdDate) : '—'}</p>
                      </div>
                    </div>
                  </div>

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
