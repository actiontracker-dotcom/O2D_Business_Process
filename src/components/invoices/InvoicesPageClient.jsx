'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Eye, DollarSign, Plus, Trash2, Loader2 } from 'lucide-react';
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

function calcItemAmounts(qty, unitPrice, discount, gstRate) {
  const basicAmount = (qty || 0) * (unitPrice || 0) - (discount || 0);
  const gstAmount = basicAmount * ((gstRate || 0) / 100);
  const totalAmount = basicAmount + gstAmount;
  return { basicAmount, gstAmount, totalAmount };
}

const EMPTY_ITEM = { partNo: '', description: '', hsnCode: '', uom: '', quantity: '', unitPrice: '', discount: '', gstRate: '', source: 'Manual' };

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
  const [items, setItems] = useState([]);
  const [orderItems, setOrderItems] = useState([]);
  const [showAddPart, setShowAddPart] = useState(false);
  const [addPartMode, setAddPartMode] = useState('order');
  const [manualItem, setManualItem] = useState({ ...EMPTY_ITEM });
  const [selectedOrderItem, setSelectedOrderItem] = useState('');
  const [removingItemId, setRemovingItemId] = useState(null);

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
    setItems([]);
    setOrderItems([]);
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
      setItems(json.data.items || []);

      // Load order items for "Add from Order" feature
      if (json.data.orderId) {
        try {
          const oRes = await fetch(`/api/orders/${json.data.orderId}`);
          const oJson = await oRes.json();
          if (oRes.ok && oJson.data?.items) {
            setOrderItems(oJson.data.items);
          }
        } catch { /* order not found */ }
      }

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
    setItems([]);
    setOrderItems([]);
    setShowAddPart(false);
  }, []);

  // Calculate totals from items
  const calculatedTotals = items.reduce(
    (acc, item) => {
      const { basicAmount, gstAmount, totalAmount } = calcItemAmounts(
        Number(item.quantity) || 0, Number(item.unitPrice) || 0,
        Number(item.discount) || 0, Number(item.gstRate) || 0
      );
      acc.basicAmount += basicAmount;
      acc.gstAmount += gstAmount;
      acc.totalAmount += totalAmount;
      return acc;
    },
    { basicAmount: 0, gstAmount: 0, totalAmount: 0 }
  );

  const handleSaveInvoice = async () => {
    if (!selectedInvoice || !formData) return;
    setUpdating(true);
    setUpdateMessage('');
    try {
      // Save invoice basic info (Invoice Status & Billing Type are read-only)
      const discountTotal = items.reduce((sum, item) => sum + (Number(item.discount) || 0), 0);
      const otherAmt = Number(invoiceDetail.otherAmount) || 0;
      const totalWithOther = calculatedTotals.totalAmount + otherAmt;
      const updates = {
        'Invoice Number': formData.invoiceNumber,
        'Invoice Date': formData.invoiceDate,
        'GST No': formData.gstNo,
        'Payment Terms': formData.paymentTerms,
        'Billing Address': formData.billingAddress,
        'Shipping Address': formData.shippingAddress,
        'Remark': formData.remark,
        'Basic Amount': calculatedTotals.basicAmount,
        'GST Amount': calculatedTotals.gstAmount,
        'Discount': discountTotal,
        'Total Invoice Amount': totalWithOther,
      };
      const res = await fetch(`/api/invoices/${selectedInvoice}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');

      // Save invoice items
      const updatedItems = [...items];
      for (let i = 0; i < updatedItems.length; i++) {
        const item = updatedItems[i];
        if (item.invoiceItemId) {
          // Update existing item
          await fetch(`/api/invoices/${selectedInvoice}/items/${item.invoiceItemId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              updates: {
                Quantity: Number(item.quantity) || 0,
                'Unit Price': Number(item.unitPrice) || 0,
                Discount: Number(item.discount) || 0,
                'GST Rate': Number(item.gstRate) || 0,
                Description: item.description || '',
              },
            }),
          });
        } else {
          // Create new item — capture the returned ID
          const createRes = await fetch(`/api/invoices/${selectedInvoice}/items`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item),
          });
          const createJson = await createRes.json();
          if (createRes.ok && createJson.invoiceItemId) {
            updatedItems[i] = { ...item, invoiceItemId: createJson.invoiceItemId };
          }
        }
      }
      setItems(updatedItems);

      setUpdateMessage('Saved successfully');
      await loadInvoiceDetail(selectedInvoice);
    } catch (err) {
      setUpdateMessage(`Error: ${err.message}`);
    } finally {
      setUpdating(false);
    }
  };

  const handleAddOrderItem = async () => {
    if (!selectedOrderItem || !selectedInvoice) return;
    const oi = orderItems.find((i) => i.orderItemId === selectedOrderItem);
    if (!oi) return;
    const newItem = {
      orderItemId: oi.orderItemId || '',
      partNo: oi.partNo || '',
      description: oi.description || '',
      hsnCode: oi.hsnCode || '',
      uom: oi.uom || '',
      quantity: oi.orderedQty || oi.requiredQty || 0,
      unitPrice: oi.unitPrice || 0,
      discount: oi.discount || 0,
      gstRate: oi.gstRate || 0,
      source: 'Order Item',
    };
    setItems((prev) => [...prev, newItem]);
    setShowAddPart(false);
    setSelectedOrderItem('');
  };

  const handleAddManualItem = () => {
    if (!manualItem.partNo && !manualItem.description) return;
    const qty = Number(manualItem.quantity) || 0;
    if (qty <= 0) return;
    setItems((prev) => [...prev, { ...manualItem, quantity: qty }]);
    setManualItem({ ...EMPTY_ITEM });
    setShowAddPart(false);
  };

  const handleRemoveItem = async (idx) => {
    if (!window.confirm('Remove this item from invoice?')) return;
    const item = items[idx];
    setRemovingItemId(idx);
    try {
      if (item.invoiceItemId) {
        await fetch(`/api/invoices/${selectedInvoice}/items/${item.invoiceItemId}`, { method: 'DELETE' });
      }
      setItems((prev) => prev.filter((_, i) => i !== idx));
    } catch (err) {
      console.error('Failed to remove item:', err);
    } finally {
      setRemovingItemId(null);
    }
  };

  const handleItemChange = (idx, field, value) => {
    setItems((prev) => prev.map((item, i) => i === idx ? { ...item, [field]: value } : item));
  };

  useEffect(() => {
    loadInvoices();
  }, [loadInvoices]);

  const visibleInvoices = invoices?.filter((inv) => {
    if (activeTab === 'All') return true;
    return inv.invoiceStatus === activeTab;
  }) || [];

  // Items not yet in invoice (for order item picker) — match by orderItemId for accurate dedup
  const availableOrderItems = orderItems.filter((oi) => {
    return !items.some((invItem) => invItem.orderItemId && invItem.orderItemId === oi.orderItemId);
  });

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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-2 sm:p-4" onClick={closeDetail}>
          <div className="bg-white rounded-xl shadow-xl w-[92vw] max-w-[1400px] h-[92vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            {/* Header — fixed */}
            <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">Invoice: {invoiceDetail.invoiceNumber}</h3>
                <p className="text-sm text-slate-600 font-medium">Customer: {invoiceDetail.customerName || invoiceDetail.customerId || '—'}</p>
                <p className="text-xs text-slate-500">Order: {invoiceDetail.orderId || '—'}</p>
              </div>
              <button
                type="button"
                onClick={closeDetail}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            {/* Scrollable content */}
            <div className="flex-1 overflow-y-auto min-h-0">
              {detailLoading ? (
                <div className="p-6"><TableSkeleton rows={5} cols={4} /></div>
              ) : formData ? (
                <div className="space-y-0">
                  {/* Basic Information */}
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Basic Information</h4>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Invoice Status</label>
                        <span className={cn('inline-flex rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', statusBadgeClass(formData.invoiceStatus))}>
                          {formData.invoiceStatus || 'Draft'}
                        </span>
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Invoice Number</label>
                        <input type="text" value={formData.invoiceNumber} onChange={(e) => setFormData(prev => ({ ...prev, invoiceNumber: e.target.value }))} disabled={updating} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60" />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Invoice Date</label>
                        <input type="date" value={formData.invoiceDate} onChange={(e) => setFormData(prev => ({ ...prev, invoiceDate: e.target.value }))} disabled={updating} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60" />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm mt-3">
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">GST No</label>
                        <input type="text" value={formData.gstNo} onChange={(e) => setFormData(prev => ({ ...prev, gstNo: e.target.value }))} disabled={updating} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60" />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Payment Terms</label>
                        <input type="text" value={formData.paymentTerms} onChange={(e) => setFormData(prev => ({ ...prev, paymentTerms: e.target.value }))} disabled={updating} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60" />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm mt-3">
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Billing Address</label>
                        <textarea value={formData.billingAddress} onChange={(e) => setFormData(prev => ({ ...prev, billingAddress: e.target.value }))} disabled={updating} rows={2} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60" />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">Shipping Address</label>
                        <textarea value={formData.shippingAddress} onChange={(e) => setFormData(prev => ({ ...prev, shippingAddress: e.target.value }))} disabled={updating} rows={2} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60" />
                      </div>
                    </div>
                  </div>

                  {/* Invoice Items / Parts */}
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-sm font-medium text-slate-700">Invoice Items / Parts ({items.length})</h4>
                      <button
                        type="button"
                        onClick={() => { setShowAddPart(!showAddPart); setAddPartMode('order'); }}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                      >
                        <Plus size={14} />
                        Add Part
                      </button>
                    </div>

                    {items.length === 0 ? (
                      <div className="text-center py-6 text-sm text-slate-500 bg-slate-50 rounded-lg">
                        <p>No invoice items added.</p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="min-w-full divide-y divide-slate-200 text-xs">
                          <thead>
                            <tr className="bg-slate-50 text-left text-[10px] font-medium uppercase tracking-wide text-slate-500">
                              <th className="px-2 py-2">Part No</th>
                              <th className="px-2 py-2 hidden sm:table-cell">Description</th>
                              <th className="px-2 py-2 hidden md:table-cell">HSN</th>
                              <th className="px-2 py-2 hidden md:table-cell">UOM</th>
                              <th className="px-2 py-2 text-right">Qty</th>
                              <th className="px-2 py-2 text-right">Unit Price</th>
                              <th className="px-2 py-2 text-right hidden lg:table-cell">Disc</th>
                              <th className="px-2 py-2 text-right hidden lg:table-cell">GST %</th>
                              <th className="px-2 py-2 text-right">Taxable</th>
                              <th className="px-2 py-2 text-right hidden md:table-cell">GST Amt</th>
                              <th className="px-2 py-2 text-right">Total</th>
                              <th className="px-2 py-2">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white">
                            {items.map((item, idx) => {
                              const a = calcItemAmounts(Number(item.quantity) || 0, Number(item.unitPrice) || 0, Number(item.discount) || 0, Number(item.gstRate) || 0);
                              return (
                                <tr key={idx} className="hover:bg-slate-50">
                                  <td className="px-2 py-2 font-medium text-slate-800">
                                    <input type="text" value={item.partNo} onChange={(e) => handleItemChange(idx, 'partNo', e.target.value)} disabled={updating} className="w-full border-0 bg-transparent text-xs p-0 focus:ring-0" />
                                  </td>
                                  <td className="px-2 py-2 text-slate-600 hidden sm:table-cell">
                                    <input type="text" value={item.description} onChange={(e) => handleItemChange(idx, 'description', e.target.value)} disabled={updating} className="w-full border-0 bg-transparent text-xs p-0 focus:ring-0" />
                                  </td>
                                  <td className="px-2 py-2 text-slate-600 hidden md:table-cell">
                                    <input type="text" value={item.hsnCode} onChange={(e) => handleItemChange(idx, 'hsnCode', e.target.value)} disabled={updating} className="w-full border-0 bg-transparent text-xs p-0 focus:ring-0" />
                                  </td>
                                  <td className="px-2 py-2 text-slate-600 hidden md:table-cell">{item.uom || '—'}</td>
                                  <td className="px-2 py-2 text-right">
                                    <input type="number" min="0" value={item.quantity} onChange={(e) => handleItemChange(idx, 'quantity', e.target.value)} disabled={updating} className="w-16 border-0 bg-transparent text-xs text-right p-0 focus:ring-0" />
                                  </td>
                                  <td className="px-2 py-2 text-right">
                                    <input type="number" min="0" step="0.01" value={item.unitPrice} onChange={(e) => handleItemChange(idx, 'unitPrice', e.target.value)} disabled={updating} className="w-20 border-0 bg-transparent text-xs text-right p-0 focus:ring-0" />
                                  </td>
                                  <td className="px-2 py-2 text-right hidden lg:table-cell">
                                    <input type="number" min="0" step="0.01" value={item.discount} onChange={(e) => handleItemChange(idx, 'discount', e.target.value)} disabled={updating} className="w-16 border-0 bg-transparent text-xs text-right p-0 focus:ring-0" />
                                  </td>
                                  <td className="px-2 py-2 text-right hidden lg:table-cell">
                                    <input type="number" min="0" max="100" value={item.gstRate} onChange={(e) => handleItemChange(idx, 'gstRate', e.target.value)} disabled={updating} className="w-14 border-0 bg-transparent text-xs text-right p-0 focus:ring-0" />
                                  </td>
                                  <td className="px-2 py-2 text-right text-slate-700">{formatCurrency(a.basicAmount)}</td>
                                  <td className="px-2 py-2 text-right text-slate-700 hidden md:table-cell">{formatCurrency(a.gstAmount)}</td>
                                  <td className="px-2 py-2 text-right font-medium text-slate-800">{formatCurrency(a.totalAmount)}</td>
                                  <td className="px-2 py-2">
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveItem(idx)}
                                      disabled={updating || removingItemId === idx}
                                      className="text-red-500 hover:text-red-700 disabled:opacity-50"
                                      title="Remove item"
                                    >
                                      {removingItemId === idx ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Add Part Form */}
                    {showAddPart && (
                      <div className="mt-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
                        <div className="flex gap-2 mb-3">
                          <button type="button" onClick={() => setAddPartMode('order')} className={cn('px-3 py-1 text-xs font-medium rounded-lg', addPartMode === 'order' ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200')}>From Order</button>
                          <button type="button" onClick={() => setAddPartMode('manual')} className={cn('px-3 py-1 text-xs font-medium rounded-lg', addPartMode === 'manual' ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200')}>Manual / Extra</button>
                        </div>

                        {addPartMode === 'order' ? (
                          <div className="flex items-end gap-3">
                            <div className="flex-1">
                              <label className="block text-xs text-slate-500 mb-1">Select Order Item</label>
                              <select value={selectedOrderItem} onChange={(e) => setSelectedOrderItem(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                                <option value="">Choose item...</option>
                                {availableOrderItems.map((oi) => (
                                  <option key={oi.orderItemId} value={oi.orderItemId}>{oi.partNo} — {oi.description || 'No description'} (Qty: {oi.orderedQty || oi.requiredQty})</option>
                                ))}
                              </select>
                            </div>
                            <button type="button" onClick={handleAddOrderItem} disabled={!selectedOrderItem} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">Add</button>
                            <button type="button" onClick={() => setShowAddPart(false)} className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50">Cancel</button>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                              <div>
                                <label className="block text-xs text-slate-500 mb-1">Part No *</label>
                                <input type="text" value={manualItem.partNo} onChange={(e) => setManualItem(prev => ({ ...prev, partNo: e.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                              </div>
                              <div>
                                <label className="block text-xs text-slate-500 mb-1">Description</label>
                                <input type="text" value={manualItem.description} onChange={(e) => setManualItem(prev => ({ ...prev, description: e.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                              </div>
                              <div>
                                <label className="block text-xs text-slate-500 mb-1">HSN</label>
                                <input type="text" value={manualItem.hsnCode} onChange={(e) => setManualItem(prev => ({ ...prev, hsnCode: e.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                              </div>
                              <div>
                                <label className="block text-xs text-slate-500 mb-1">UOM</label>
                                <input type="text" value={manualItem.uom} onChange={(e) => setManualItem(prev => ({ ...prev, uom: e.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                              </div>
                            </div>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                              <div>
                                <label className="block text-xs text-slate-500 mb-1">Quantity *</label>
                                <input type="number" min="1" value={manualItem.quantity} onChange={(e) => setManualItem(prev => ({ ...prev, quantity: e.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                              </div>
                              <div>
                                <label className="block text-xs text-slate-500 mb-1">Unit Price *</label>
                                <input type="number" min="0" step="0.01" value={manualItem.unitPrice} onChange={(e) => setManualItem(prev => ({ ...prev, unitPrice: e.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                              </div>
                              <div>
                                <label className="block text-xs text-slate-500 mb-1">Discount</label>
                                <input type="number" min="0" step="0.01" value={manualItem.discount} onChange={(e) => setManualItem(prev => ({ ...prev, discount: e.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                              </div>
                              <div>
                                <label className="block text-xs text-slate-500 mb-1">GST %</label>
                                <input type="number" min="0" max="100" value={manualItem.gstRate} onChange={(e) => setManualItem(prev => ({ ...prev, gstRate: e.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                              </div>
                            </div>
                            <div className="flex gap-2">
                              <button type="button" onClick={handleAddManualItem} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">Add Item</button>
                              <button type="button" onClick={() => setShowAddPart(false)} className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-50">Cancel</button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Amount Summary */}
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200">
                    <h4 className="text-sm font-medium text-slate-700 mb-3">Amount Summary</h4>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-sm">
                      <div className="text-center p-3 bg-slate-50 rounded-lg">
                        <p className="text-xs text-slate-500">Basic Amount</p>
                        <p className="text-lg font-bold text-slate-900">{formatCurrency(calculatedTotals.basicAmount)}</p>
                      </div>
                      <div className="text-center p-3 bg-blue-50 rounded-lg">
                        <p className="text-xs text-blue-700">GST Amount</p>
                        <p className="text-lg font-bold text-blue-900">{formatCurrency(calculatedTotals.gstAmount)}</p>
                      </div>
                      <div className="text-center p-3 bg-slate-50 rounded-lg">
                        <p className="text-xs text-slate-500">Other Amount</p>
                        <p className="text-lg font-bold text-slate-900">{formatCurrency(invoiceDetail.otherAmount)}</p>
                      </div>
                      <div className="text-center p-3 bg-amber-50 rounded-lg">
                        <p className="text-xs text-amber-700">Discount</p>
                        <p className="text-lg font-bold text-amber-900">{formatCurrency(items.reduce((sum, item) => sum + (Number(item.discount) || 0), 0))}</p>
                      </div>
                      <div className="text-center p-3 bg-emerald-50 rounded-lg">
                        <p className="text-xs text-emerald-700">Total Amount</p>
                        <p className="text-lg font-bold text-emerald-900">{formatCurrency(calculatedTotals.totalAmount + (Number(invoiceDetail.otherAmount) || 0))}</p>
                      </div>
                    </div>
                  </div>

                  {/* Remark + Metadata */}
                  <div className="px-4 sm:px-6 py-4 border-b border-slate-200">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
                      <div className="md:col-span-2">
                        <label className="block text-xs text-slate-500 mb-1">Remark</label>
                        <textarea value={formData.remark} onChange={(e) => setFormData(prev => ({ ...prev, remark: e.target.value }))} disabled={updating} rows={2} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60" />
                      </div>
                      <div className="space-y-2 text-xs">
                        <div><span className="text-slate-500">Created By:</span> <span className="font-medium">{invoiceDetail.createdBy || '—'}</span></div>
                        <div><span className="text-slate-500">Created:</span> <span className="font-medium">{invoiceDetail.createdDate ? formatDisplayDate(invoiceDetail.createdDate) : '—'}</span></div>
                        <div><span className="text-slate-500">Customer ID:</span> <span className="font-medium">{invoiceDetail.customerId || '—'}</span></div>
                      </div>
                    </div>
                  </div>

                  {/* Payment Summary */}
                  {invoiceDetail.invoiceStatus !== 'Cancelled' && paymentSummary && (
                    <div className="px-4 sm:px-6 py-4 border-b border-slate-200">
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
                          <p className="text-lg font-bold text-amber-900">{formatCurrency(Math.max((calculatedTotals.totalAmount + (Number(invoiceDetail.otherAmount) || 0)) - paymentSummary.totalPaid, 0))}</p>
                        </div>
                        <div className="text-center p-3 bg-slate-50 rounded-lg">
                          <p className="text-xs text-slate-500">Invoice Amount</p>
                          <p className="text-lg font-bold text-slate-900">{formatCurrency(calculatedTotals.totalAmount + (Number(invoiceDetail.otherAmount) || 0))}</p>
                        </div>
                        <div className="text-center p-3 bg-slate-50 rounded-lg">
                          <p className="text-xs text-slate-500">Payment Status</p>
                          <p className="text-lg font-bold text-slate-900">{paymentSummary.totalPaid >= (calculatedTotals.totalAmount + (Number(invoiceDetail.otherAmount) || 0)) && (calculatedTotals.totalAmount + (Number(invoiceDetail.otherAmount) || 0)) > 0 ? 'Paid' : paymentSummary.totalPaid > 0 ? 'Partially Paid' : 'Unpaid'}</p>
                        </div>
                      </div>

                      {((calculatedTotals.totalAmount + (Number(invoiceDetail.otherAmount) || 0)) - paymentSummary.totalPaid) > 0 && (
                        <div className="bg-slate-50 rounded-lg p-4 mt-3">
                          <h5 className="text-xs font-medium text-slate-700 mb-3">Record Payment</h5>
                          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
                            <div>
                              <label className="block text-xs text-slate-500 mb-1">Amount *</label>
                              <input type="number" value={paymentForm.paymentAmount} onChange={(e) => setPaymentForm({ ...paymentForm, paymentAmount: e.target.value })} placeholder="0.00" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                            </div>
                            <div>
                              <label className="block text-xs text-slate-500 mb-1">Payment Date</label>
                              <input type="date" value={paymentForm.paymentDate} onChange={(e) => setPaymentForm({ ...paymentForm, paymentDate: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                            </div>
                            <div>
                              <label className="block text-xs text-slate-500 mb-1">Payment Mode</label>
                              <select value={paymentForm.paymentMode} onChange={(e) => setPaymentForm({ ...paymentForm, paymentMode: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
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
                              <input type="text" value={paymentForm.transactionReference} onChange={(e) => setPaymentForm({ ...paymentForm, transactionReference: e.target.value })} placeholder="Optional" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                            </div>
                            <div>
                              <label className="block text-xs text-slate-500 mb-1">Bank</label>
                              <input type="text" value={paymentForm.bank} onChange={(e) => setPaymentForm({ ...paymentForm, bank: e.target.value })} placeholder="Optional" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                            </div>
                            <div className="flex items-end">
                              <button type="button" onClick={() => handleRecordPayment(selectedInvoice)} disabled={!paymentForm.paymentAmount || recordingPayment} className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed">
                                {recordingPayment ? 'Saving...' : 'Record Payment'}
                              </button>
                            </div>
                          </div>
                          <div className="mt-3">
                            <label className="block text-xs text-slate-500 mb-1">Remark</label>
                            <input type="text" value={paymentForm.remark} onChange={(e) => setPaymentForm({ ...paymentForm, remark: e.target.value })} placeholder="Optional remark" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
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

                  {/* Messages */}
                  <div className="px-4 sm:px-6 py-3 space-y-2">
                    {updateMessage && (
                      <p className={`rounded-lg px-3 py-2 text-xs font-medium ${updateMessage.startsWith('Error') ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'}`}>
                        {updateMessage}
                      </p>
                    )}
                    {paymentMessage && (
                      <p className={`rounded-lg px-3 py-2 text-xs font-medium ${paymentMessage.startsWith('Error') ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200' : 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'}`}>
                        {paymentMessage}
                      </p>
                    )}
                  </div>

                  {/* Save Button — fixed at bottom */}
                  <div className="px-4 sm:px-6 py-4 border-t border-slate-200 bg-slate-50 shrink-0">
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleSaveInvoice}
                        disabled={updating}
                        className="flex items-center gap-2 rounded-lg bg-navy-900 px-6 py-2.5 text-sm font-medium text-white hover:bg-navy-800 transition-colors disabled:opacity-60"
                      >
                        {updating && <Loader2 size={14} className="animate-spin" />}
                        Save Changes
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-500 p-6">No data found.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
