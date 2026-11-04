'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Eye } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { moduleCanAct, LIFECYCLE_TABS, LIFECYCLE_BADGE_CLASS } from '@/lib/orders/orderLifecycle';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { computePresetDates } from '@/lib/utils/datePresets';
import Pagination from '@/components/tables/Pagination';

// Single master Order Lifecycle Status — identical on every module page.
const STATUS_TABS = ['Active Payments', 'All Payments (History)', ...LIFECYCLE_TABS];

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function PaymentsPageClient() {
  const { role, moduleAccess } = useSession();
  const user = { role, moduleAccess };
  const [payments, setPayments] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('Active Payments');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [paymentDetail, setPaymentDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [formData, setFormData] = useState(null);
  const [verifying, setVerifying] = useState(false);

  // Filter states
  const [search, setSearch] = useState('');
  const [customer, setCustomer] = useState('');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('');
  const [paymentModeFilter, setPaymentModeFilter] = useState('');
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filterOptions, setFilterOptions] = useState({ customers: [], statuses: [], modes: [] });

  const loadPayments = useCallback(async (pageNum = 1) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });
      params.set('status', activeTab === 'Active Payments' ? 'active' : 'all');
      if (search) params.set('search', search);
      if (customer) params.set('customer', customer);
      if (paymentStatusFilter) params.set('paymentStatus', paymentStatusFilter);
      if (paymentModeFilter) params.set('paymentMode', paymentModeFilter);
      if (dateRange) params.set('dateRange', dateRange);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);

      const res = await fetch(`/api/payments?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load payments');
      setPayments(json.data || []);
      setPagination(json.pagination || null);
      if (json.filterOptions) {
        setFilterOptions({
          customers: json.filterOptions.customers || [],
          statuses: json.filterOptions.statuses || [],
          modes: json.filterOptions.modes || [],
        });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [activeTab, search, customer, paymentStatusFilter, paymentModeFilter, dateRange, dateFrom, dateTo]);

  useEffect(() => {
    loadPayments(page);
  }, [loadPayments, page]);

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
    setPaymentStatusFilter('');
    setPaymentModeFilter('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const loadPaymentDetail = useCallback(async (paymentId) => {
    setDetailLoading(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/payments/${paymentId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load payment');
      setPaymentDetail(json.data);
      setSelectedPayment(paymentId);
      setFormData({
        paymentStatus: json.data.paymentStatus || 'Pending',
        paymentAmount: json.data.paymentAmount || 0,
        paymentDate: json.data.paymentDate || '',
        paymentMode: json.data.paymentMode || '',
        transactionReference: json.data.transactionReference || '',
        bank: json.data.bank || '',
        verifiedBy: json.data.verifiedBy || '',
        verificationDate: json.data.verificationDate || '',
        remark: json.data.remark || '',
      });
    } catch (err) {
      setError(err.message);
      setSelectedPayment(null);
      setPaymentDetail(null);
      setFormData(null);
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

  const handleVerifyPayment = useCallback(async (paymentId) => {
    setVerifying(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/payments/${paymentId}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to verify payment');

      const lines = [];
      if (json.alreadyVerified) {
        lines.push('Payment is already verified.');
      } else {
        lines.push('Payment verified successfully.');
      }
      if (json.orderId) {
        lines.push('Order moved to Dispatch.');
      }
      const d = json.dispatch;
      if (d?.created && d.dispatchId) {
        lines.push(`Dispatch record created: ${d.dispatchId}`);
      } else if (d?.existing && d.dispatchId) {
        lines.push(`Existing Dispatch: ${d.dispatchId}`);
      } else if (d?.reason) {
        lines.push(d.reason);
      }
      if (d?.failed) {
        lines.push(`Dispatch creation failed: ${d.reason || 'unknown error'}`);
      }
      setUpdateMessage(lines.join(' '));

      await loadPaymentDetail(paymentId);
      await loadPayments();
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setVerifying(false);
    }
  }, [loadPaymentDetail, loadPayments]);

  const closeDetail = useCallback(() => {
    setSelectedPayment(null);
    setPaymentDetail(null);
    setFormData(null);
    setUpdateMessage('');
  }, []);

  const handleSavePayment = async () => {
    if (!selectedPayment || !formData) return;
    setUpdating(true);
    setUpdateMessage('');
    try {
      const updates = {
        'Payment Amount': formData.paymentAmount,
        'Payment Date': formData.paymentDate,
        'Payment Mode': formData.paymentMode,
        'Transaction Reference': formData.transactionReference,
        'Bank': formData.bank,
        'Remark': formData.remark,
      };
      const res = await fetch(`/api/payments/${selectedPayment}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      setPaymentDetail(prev => ({ ...prev, ...formData }));
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  };

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  const visiblePayments = payments || [];

  return (
    <div className="space-y-4">
      <CommonFilterBar
        stageTitle="Active Payments Stage"
        search={search}
        onSearchChange={(val) => { setSearch(val); setPage(1); }}
        searchPlaceholder="Search Payment ID, Invoice ID, Order ID, Company, Ref..."
        dateRange={dateRange}
        onDateRangeChange={handleDateRangeChange}
        dateFrom={dateFrom}
        onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
        dateTo={dateTo}
        onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
        dropdowns={[
          { key: 'customer', label: 'Company / Customer', value: customer, onChange: (val) => { setCustomer(val); setPage(1); }, options: filterOptions.customers },
          { key: 'paymentStatus', label: 'Payment Status', value: paymentStatusFilter, onChange: (val) => { setPaymentStatusFilter(val); setPage(1); }, options: filterOptions.statuses },
          { key: 'paymentMode', label: 'Payment Mode', value: paymentModeFilter, onChange: (val) => { setPaymentModeFilter(val); setPage(1); }, options: filterOptions.modes },
        ]}
        onClearFilters={handleClearFilters}
        onApplyFilters={() => loadPayments(1)}
        onRefresh={() => loadPayments(page)}
        loading={loading}
      />

      {error ? (
        <ErrorState message={error} onRetry={loadPayments} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={8} />
        </div>
      ) : visiblePayments.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title="No payments found"
            description="Payments are recorded against Invoices from the Invoice detail page."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Payment Date</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3">Order Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visiblePayments.map((p) => (
                <tr key={p.paymentId} className="hover:bg-slate-50">
                  <td className="px-4 py-3 text-slate-700">{p.customerName || p.customerId || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {p.paymentDate ? formatDisplayDate(p.paymentDate) : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-800">{formatCurrency(p.paymentAmount)}</td>
                  <td className="px-4 py-3 text-slate-600">{p.paymentMode || '—'}</td>
                  <td className="px-4 py-3">
                    {p.orderLifecycle ? (
                      <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(p.orderLifecycle))}>
                        {p.orderLifecycle}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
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

      {selectedPayment && paymentDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Payment: {paymentDetail.paymentId}</h3>
                <p className="text-sm text-slate-500">Invoice: {paymentDetail.invoiceId || '—'}</p>
                <p className="text-sm text-slate-600 font-medium">Customer: {paymentDetail.customerName || paymentDetail.customerId || '—'}</p>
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
                      <span className={cn('inline-flex rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', statusBadgeClass(paymentDetail?.orderLifecycle))}>
                        {paymentDetail?.orderLifecycle || '—'}
                      </span>
                      <p className="mt-1 text-[11px] text-slate-400">Advances via Verify Payment only</p>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Payment Amount</label>
                      <input
                        type="number"
                        value={formData.paymentAmount}
                        onChange={(e) => setFormData(prev => ({ ...prev, paymentAmount: parseFloat(e.target.value) || 0 }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Payment Date</label>
                      <input
                        type="date"
                        value={formData.paymentDate}
                        onChange={(e) => setFormData(prev => ({ ...prev, paymentDate: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Payment Mode</label>
                      <select
                        value={formData.paymentMode}
                        onChange={(e) => setFormData(prev => ({ ...prev, paymentMode: e.target.value }))}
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
                        value={formData.transactionReference}
                        onChange={(e) => setFormData(prev => ({ ...prev, transactionReference: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Bank</label>
                      <input
                        type="text"
                        value={formData.bank}
                        onChange={(e) => setFormData(prev => ({ ...prev, bank: e.target.value }))}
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
                        value={formData.verifiedBy}
                        onChange={(e) => setFormData(prev => ({ ...prev, verifiedBy: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Verification Date</label>
                      <input
                        type="date"
                        value={formData.verificationDate}
                        onChange={(e) => setFormData(prev => ({ ...prev, verificationDate: e.target.value }))}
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

                  <div className="flex justify-end gap-3">
                    {paymentDetail.paymentStatus === 'Pending'
                      && paymentDetail.orderLifecycle === 'Payment'
                      && moduleCanAct('verifyPayment', user) && (
                      <button
                        type="button"
                        onClick={() => handleVerifyPayment(selectedPayment)}
                        disabled={verifying || updating}
                        className="rounded-lg bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-700 transition-colors disabled:opacity-60"
                      >
                        {verifying ? 'Verifying...' : 'Verify Payment'}
                      </button>
                    )}
                    {paymentDetail.paymentStatus !== 'Pending'
                      || paymentDetail.orderLifecycle !== 'Payment' ? (
                      <span className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200">
                        {paymentDetail.orderLifecycle === 'Dispatch' || paymentDetail.orderLifecycle === 'Delivery' || paymentDetail.orderLifecycle === 'Delivered'
                          ? 'Payment verified — next action on Dispatch page'
                          : `Order Status: ${paymentDetail.orderLifecycle || '—'}`}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={handleSavePayment}
                      disabled={updating}
                      className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 transition-colors disabled:opacity-60"
                    >
                      Save Changes
                    </button>
                  </div>

                  <div className="border-t border-slate-200 pt-4 text-sm">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <div>
                        <p className="text-xs text-slate-500">Invoice Amount</p>
                        <p className="font-medium">{formatCurrency(paymentDetail.invoiceAmount)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Order ID</p>
                        <p className="font-medium">{paymentDetail.orderId || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Order Status</p>
                        <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(paymentDetail.orderLifecycle))}>
                          {paymentDetail.orderLifecycle || '—'}
                        </span>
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
