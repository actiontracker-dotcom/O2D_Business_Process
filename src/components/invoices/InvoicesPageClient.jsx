'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Eye, DollarSign } from 'lucide-react';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS = ['All', 'Draft', 'Sent', 'Paid', 'Overdue', 'Cancelled'];

const STATUS_BADGE = {
  Draft: 'bg-slate-100 text-slate-700 ring-slate-300',
  Sent: 'bg-blue-50 text-blue-700 ring-blue-200',
  Paid: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  Overdue: 'bg-amber-50 text-amber-700 ring-amber-200',
  Cancelled: 'bg-rose-50 text-rose-700 ring-rose-200',
};

function statusBadgeClass(status) {
  return STATUS_BADGE[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

export default function InvoicesPageClient() {
  const [invoices, setInvoices] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('All');
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [invoiceDetail, setInvoiceDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [paymentSummary, setPaymentSummary] = useState(null);
  const [recordingPayment, setRecordingPayment] = useState(false);
  const [paymentForm, setPaymentForm] = useState({ paymentAmount: '', paymentDate: '', paymentMode: '', transactionReference: '', bank: '', remark: '' });
  const [paymentMessage, setPaymentMessage] = useState('');
  const [formData, setFormData] = useState(null);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/invoices');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load invoices');
      setInvoices(json.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPaymentSummary = useCallback(async (invoiceId) => {
    try {
      const res = await fetch(`/api/payments?invoiceId=${invoiceId}`);
      const json = await res.json();
      if (res.ok && json.data) {
        setPaymentSummary(json.data);
      }
    } catch (err) {
      console.error('Failed to load payment summary:', err);
    }
  }, []);

  const loadInvoiceDetail = useCallback(async (invoiceId) => {
    setDetailLoading(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/invoices/${invoiceId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load invoice');
      setInvoiceDetail(json.data);
      setSelectedInvoice(invoiceId);
      setFormData({
        invoiceStatus: json.data.invoiceStatus || 'Draft',
        invoiceNumber: json.data.invoiceNumber || '',
        invoiceDate: json.data.invoiceDate || '',
        billingType: json.data.billingType || '',
        gstNo: json.data.gstNo || '',
        paymentTerms: json.data.paymentTerms || '',
        billingAddress: json.data.billingAddress || '',
        shippingAddress: json.data.shippingAddress || '',
        remark: json.data.remark || '',
      });
      await loadPaymentSummary(invoiceId);
    } catch (err) {
      setError(err.message);
      setSelectedInvoice(null);
      setInvoiceDetail(null);
      setFormData(null);
    } finally {
      setDetailLoading(false);
    }
  }, [loadPaymentSummary]);

  const handleUpdateInvoice = useCallback(async (invoiceId, updates) => {
    setUpdating(true);
    setUpdateMessage('');
    try {
      const res = await fetch(`/api/invoices/${invoiceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      await loadInvoiceDetail(invoiceId);
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  }, [loadInvoiceDetail]);

  const handleRecordPayment = useCallback(async (invoiceId) => {
    setRecordingPayment(true);
    setPaymentMessage('');
    try {
      const res = await fetch('/api/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoiceId, ...paymentForm }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to record payment');
      setPaymentMessage(`Payment recorded: ${json.paymentId}`);
      setPaymentForm({ paymentAmount: '', paymentDate: '', paymentMode: '', transactionReference: '', bank: '', remark: '' });
      await loadPaymentSummary(invoiceId);
      await loadInvoiceDetail(invoiceId);
    } catch (err) {
      setPaymentMessage(`Error: ${err.message}`);
    } finally {
      setRecordingPayment(false);
    }
  }, [paymentForm, loadPaymentSummary, loadInvoiceDetail]);

  const closeDetail = useCallback(() => {
    setSelectedInvoice(null);
    setInvoiceDetail(null);
    setFormData(null);
    setUpdateMessage('');
    setPaymentSummary(null);
    setPaymentMessage('');
    setPaymentForm({ paymentAmount: '', paymentDate: '', paymentMode: '', transactionReference: '', bank: '', remark: '' });
  }, []);

  const handleSaveInvoice = async () => {
    if (!selectedInvoice || !formData) return;
    setUpdating(true);
    setUpdateMessage('');
    try {
      const updates = {
        'Invoice Status': formData.invoiceStatus,
        'Invoice Number': formData.invoiceNumber,
        'Invoice Date': formData.invoiceDate,
        'Billing Type': formData.billingType,
        'GST No': formData.gstNo,
        'Payment Terms': formData.paymentTerms,
        'Billing Address': formData.billingAddress,
        'Shipping Address': formData.shippingAddress,
        'Remark': formData.remark,
      };
      const res = await fetch(`/api/invoices/${selectedInvoice}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      setUpdateMessage('Updated successfully');
      setInvoiceDetail(prev => ({ ...prev, ...formData }));
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  };

  useEffect(() => {
    loadInvoices();
  }, [loadInvoices]);

  const visibleInvoices = invoices?.filter((inv) => {
    if (activeTab === 'All') return true;
    return inv.invoiceStatus === activeTab;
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
          onClick={loadInvoices}
          className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50"
        >
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={loadInvoices} />
      ) : loading ? (
        <div className="table-shell">
          <TableSkeleton rows={8} cols={7} />
        </div>
      ) : visibleInvoices.length === 0 ? (
        <div className="table-shell">
          <EmptyState
            title={activeTab === 'All' ? 'No invoices yet' : `No ${activeTab} invoices`}
            description="Invoices are created from Orders when all items are Ready for billing."
          />
        </div>
      ) : (
        <div className="table-shell">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Invoice Number</th>
                <th className="px-4 py-3">Order ID</th>
                <th className="px-4 py-3">Invoice Date</th>
                <th className="px-4 py-3 text-right">Basic Amount</th>
                <th className="px-4 py-3 text-right">GST Amount</th>
                <th className="px-4 py-3 text-right">Total Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {visibleInvoices.map((inv) => (
                <tr key={inv.invoiceId} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{inv.invoiceNumber}</td>
                  <td className="px-4 py-3 text-slate-600">{inv.orderId || '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {inv.invoiceDate ? formatDisplayDate(inv.invoiceDate) : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatCurrency(inv.basicAmount)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700">{formatCurrency(inv.gstAmount)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-800">{formatCurrency(inv.totalInvoiceAmount)}</td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', statusBadgeClass(inv.invoiceStatus))}>
                      {inv.invoiceStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => loadInvoiceDetail(inv.invoiceId)}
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
            {formatNumber(visibleInvoices.length)} invoice(s)
          </p>
        </div>
      )}

      {selectedInvoice && invoiceDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Invoice: {invoiceDetail.invoiceNumber}</h3>
                <p className="text-sm text-slate-500">Order: {invoiceDetail.orderId || '—'}</p>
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
                      <label className="block text-xs text-slate-500 mb-1">Invoice Status</label>
                      <select
                        value={formData.invoiceStatus}
                        onChange={(e) => setFormData(prev => ({ ...prev, invoiceStatus: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      >
                        <option value="Draft">Draft</option>
                        <option value="Sent">Sent</option>
                        <option value="Paid">Paid</option>
                        <option value="Overdue">Overdue</option>
                        <option value="Cancelled">Cancelled</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Invoice Number</label>
                      <input
                        type="text"
                        value={formData.invoiceNumber}
                        onChange={(e) => setFormData(prev => ({ ...prev, invoiceNumber: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Invoice Date</label>
                      <input
                        type="date"
                        value={formData.invoiceDate}
                        onChange={(e) => setFormData(prev => ({ ...prev, invoiceDate: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Billing Type</label>
                      <input
                        type="text"
                        value={formData.billingType}
                        onChange={(e) => setFormData(prev => ({ ...prev, billingType: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">GST No</label>
                      <input
                        type="text"
                        value={formData.gstNo}
                        onChange={(e) => setFormData(prev => ({ ...prev, gstNo: e.target.value }))}
                        disabled={updating}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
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
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Billing Address</label>
                      <textarea
                        value={formData.billingAddress}
                        onChange={(e) => setFormData(prev => ({ ...prev, billingAddress: e.target.value }))}
                        disabled={updating}
                        rows={3}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">Shipping Address</label>
                      <textarea
                        value={formData.shippingAddress}
                        onChange={(e) => setFormData(prev => ({ ...prev, shippingAddress: e.target.value }))}
                        disabled={updating}
                        rows={3}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleSaveInvoice}
                      disabled={updating}
                      className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 transition-colors disabled:opacity-60"
                    >
                      Save Changes
                    </button>
                  </div>

                  <div className="border-t border-slate-200 pt-4">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Amount Summary</h4>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-sm">
                      <div className="text-center p-3 bg-slate-50 rounded-lg">
                        <p className="text-xs text-slate-500">Basic Amount</p>
                        <p className="text-lg font-bold text-slate-900">{formatCurrency(invoiceDetail.basicAmount)}</p>
                      </div>
                      <div className="text-center p-3 bg-blue-50 rounded-lg">
                        <p className="text-xs text-blue-700">GST Amount</p>
                        <p className="text-lg font-bold text-blue-900">{formatCurrency(invoiceDetail.gstAmount)}</p>
                      </div>
                      <div className="text-center p-3 bg-slate-50 rounded-lg">
                        <p className="text-xs text-slate-500">Other Amount</p>
                        <p className="text-lg font-bold text-slate-900">{formatCurrency(invoiceDetail.otherAmount)}</p>
                      </div>
                      <div className="text-center p-3 bg-amber-50 rounded-lg">
                        <p className="text-xs text-amber-700">Discount</p>
                        <p className="text-lg font-bold text-amber-900">{formatCurrency(invoiceDetail.discount)}</p>
                      </div>
                      <div className="text-center p-3 bg-emerald-50 rounded-lg">
                        <p className="text-xs text-emerald-700">Total Amount</p>
                        <p className="text-lg font-bold text-emerald-900">{formatCurrency(invoiceDetail.totalInvoiceAmount)}</p>
                      </div>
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

                  <div className="border-t border-slate-200 pt-4 text-sm">
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                      <div>
                        <p className="text-xs text-slate-500">Created By</p>
                        <p className="font-medium">{invoiceDetail.createdBy || '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Created Date</p>
                        <p className="font-medium">{invoiceDetail.createdDate ? formatDisplayDate(invoiceDetail.createdDate) : '—'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">Customer ID</p>
                        <p className="font-medium">{invoiceDetail.customerId || '—'}</p>
                      </div>
                    </div>
                  </div>

                  {invoiceDetail.invoiceStatus !== 'Cancelled' && paymentSummary && (
                    <div className="border-t border-slate-200 pt-4">
                      <h4 className="text-sm font-medium text-slate-700 mb-3 flex items-center gap-2">
                        <DollarSign size={16} />
                        Payment Summary
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm mb-4">
                        <div className="text-center p-3 bg-emerald-50 rounded-lg">
                          <p className="text-xs text-emerald-700">Total Paid</p>
                          <p className="text-lg font-bold text-emerald-900">{formatCurrency(paymentSummary.totalPaid)}</p>
                        </div>
                        <div className="text-center p-3 bg-amber-50 rounded-lg">
                          <p className="text-xs text-amber-700">Balance Due</p>
                          <p className="text-lg font-bold text-amber-900">{formatCurrency(paymentSummary.balance)}</p>
                        </div>
                        <div className="text-center p-3 bg-slate-50 rounded-lg">
                          <p className="text-xs text-slate-500">Invoice Amount</p>
                          <p className="text-lg font-bold text-slate-900">{formatCurrency(paymentSummary.invoiceAmount)}</p>
                        </div>
                        <div className="text-center p-3 bg-slate-50 rounded-lg">
                          <p className="text-xs text-slate-500">Payment Status</p>
                          <p className="text-lg font-bold text-slate-900">{paymentSummary.paymentStatus}</p>
                        </div>
                      </div>

                      {paymentSummary.balance > 0 && (
                        <div className="bg-slate-50 rounded-lg p-4 mt-3">
                          <h5 className="text-xs font-medium text-slate-700 mb-3">Record Payment</h5>
                          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
                            <div>
                              <label className="block text-xs text-slate-500 mb-1">Amount *</label>
                              <input
                                type="number"
                                value={paymentForm.paymentAmount}
                                onChange={(e) => setPaymentForm({ ...paymentForm, paymentAmount: e.target.value })}
                                placeholder="0.00"
                                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-slate-500 mb-1">Payment Date</label>
                              <input
                                type="date"
                                value={paymentForm.paymentDate}
                                onChange={(e) => setPaymentForm({ ...paymentForm, paymentDate: e.target.value })}
                                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-slate-500 mb-1">Payment Mode</label>
                              <select
                                value={paymentForm.paymentMode}
                                onChange={(e) => setPaymentForm({ ...paymentForm, paymentMode: e.target.value })}
                                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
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
                              <label className="block text-xs text-slate-500 mb-1">Transaction Ref</label>
                              <input
                                type="text"
                                value={paymentForm.transactionReference}
                                onChange={(e) => setPaymentForm({ ...paymentForm, transactionReference: e.target.value })}
                                placeholder="Optional"
                                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-slate-500 mb-1">Bank</label>
                              <input
                                type="text"
                                value={paymentForm.bank}
                                onChange={(e) => setPaymentForm({ ...paymentForm, bank: e.target.value })}
                                placeholder="Optional"
                                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                              />
                            </div>
                            <div className="flex items-end">
                              <button
                                type="button"
                                onClick={() => handleRecordPayment(selectedInvoice)}
                                disabled={!paymentForm.paymentAmount || recordingPayment}
                                className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {recordingPayment ? 'Saving...' : 'Record Payment'}
                              </button>
                            </div>
                          </div>
                          <div className="mt-3">
                            <label className="block text-xs text-slate-500 mb-1">Remark</label>
                            <input
                              type="text"
                              value={paymentForm.remark}
                              onChange={(e) => setPaymentForm({ ...paymentForm, remark: e.target.value })}
                              placeholder="Optional remark"
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </div>
                        </div>
                      )}

                      {paymentSummary.payments && paymentSummary.payments.length > 0 && (
                        <div className="mt-3">
                          <h5 className="text-xs font-medium text-slate-700 mb-2">Payment History ({paymentSummary.payments.length})</h5>
                          <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg">
                            <table className="min-w-full divide-y divide-slate-200 text-xs">
                              <thead className="bg-slate-50 sticky top-0">
                                <tr>
                                  <th className="px-3 py-2 text-left font-medium text-slate-500">ID</th>
                                  <th className="px-3 py-2 text-left font-medium text-slate-500">Date</th>
                                  <th className="px-3 py-2 text-right font-medium text-slate-500">Amount</th>
                                  <th className="px-3 py-2 text-left font-medium text-slate-500">Mode</th>
                                  <th className="px-3 py-2 text-left font-medium text-slate-500">Status</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 bg-white">
                                {paymentSummary.payments.map((pay) => (
                                  <tr key={pay.paymentId}>
                                    <td className="px-3 py-2 font-medium text-slate-800">{pay.paymentId}</td>
                                    <td className="px-3 py-2 text-slate-600">{pay.paymentDate || '—'}</td>
                                    <td className="px-3 py-2 text-right font-medium text-slate-800">{formatCurrency(pay.paymentAmount)}</td>
                                    <td className="px-3 py-2 text-slate-600">{pay.paymentMode || '—'}</td>
                                    <td className="px-3 py-2">
                                      <span className={cn('inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset', {
                                        'bg-amber-50 text-amber-700 ring-amber-200': pay.paymentStatus === 'Pending',
                                        'bg-blue-50 text-blue-700 ring-blue-200': pay.paymentStatus === 'Verified',
                                        'bg-emerald-50 text-emerald-700 ring-emerald-200': pay.paymentStatus === 'Cleared',
                                        'bg-rose-50 text-rose-700 ring-rose-200': pay.paymentStatus === 'Rejected',
                                      })}>
                                        {pay.paymentStatus}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {paymentMessage && (
                    <p className={`rounded-lg px-3 py-2 text-xs font-medium ${paymentMessage.startsWith('Error') ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'}`}>
                      {paymentMessage}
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
    </div>
  );
}
