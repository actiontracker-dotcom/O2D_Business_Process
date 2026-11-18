'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, RefreshCw, AlertCircle, FileText, CheckCircle2, DollarSign, Send, FileDown } from 'lucide-react';
import { generateInvoicePdf } from '@/lib/pdf/generateInvoicePdf';
import { TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import TrackerTimeline from '@/components/orders/TrackerTimeline';
import { useAppShell } from '@/components/layout/AppShell';

export default function InvoiceDetailPageClient({ invoiceId, titlePrefix = 'Invoice Details' }) {
  const router = useRouter();
  const { setTitle } = useAppShell();
  const [invoiceDetail, setInvoiceDetail] = useState(null);
  const [orderData, setOrderData] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const customerName = invoiceDetail?.invoice?.customerName || orderData?.customerName;

  useEffect(() => {
    if (customerName) {
      setTitle(`${titlePrefix}: ${customerName}`);
    }
  }, [customerName, titlePrefix, setTitle]);

  const loadData = useCallback(async () => {
    if (!invoiceId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Invoice details');

      setInvoiceDetail(json.data);

      const orderId = json.data?.orderId || json.data?.invoice?.orderId;
      if (orderId) {
        const [timelineRes, orderRes] = await Promise.all([
          fetch(`/api/orders/${orderId}/timeline`).catch(() => null),
          fetch(`/api/orders/${orderId}`).catch(() => null),
        ]);
        if (timelineRes && timelineRes.ok) {
          const tJson = await timelineRes.json();
          setTimeline(tJson.data);
        }
        if (orderRes && orderRes.ok) {
          const oJson = await orderRes.json();
          setOrderData(oJson.data?.order || null);
        }
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [invoiceId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleBack = () => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/invoices');
    }
  };

  const invoice = invoiceDetail?.invoice || invoiceDetail;
  const items = invoiceDetail?.items || [];
  const paymentSummary = invoiceDetail?.paymentSummary;

  const handleDownloadPdf = () => {
    if (!invoice) return;
    generateInvoicePdf(invoice, orderData || { customerName: invoice.customerName, orderId: invoice.orderId }, items);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header & Back Button */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 transition-colors"
          >
            <ArrowLeft size={16} /> Back to Invoices
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">
                Invoice: {invoice?.invoiceNumber || invoiceId}
              </h1>
              <span className="inline-flex rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 ring-1 ring-inset ring-blue-200">
                {invoice?.invoiceStatus || 'Draft'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Order ID: <span className="font-mono font-medium text-slate-800">{invoice?.orderId || '—'}</span> ·
              Customer: <span className="font-medium text-slate-800">{invoice?.customerName || '—'}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {invoice && (
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
            >
              <FileDown size={15} /> Download Invoice PDF
            </button>
          )}

        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800">
          <AlertCircle size={24} className="mx-auto mb-2 text-rose-600" />
          <p className="font-semibold">{error}</p>
          <button type="button" onClick={loadData} className="mt-3 rounded-lg bg-white border border-rose-200 px-4 py-1.5 text-xs font-medium text-rose-700 shadow-sm">
            Retry
          </button>
        </div>
      ) : invoice ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Overview Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Invoice Summary</h2>
                  <p className="text-xs text-slate-500">Invoice Number: <span className="font-mono font-semibold text-slate-800">{invoice.invoiceNumber || invoiceId}</span></p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
                >
                  <FileDown size={16} /> Download Invoice PDF
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <p className="text-slate-500">Basic Amount</p>
                  <p className="text-sm font-bold text-slate-900">{formatCurrency(invoice.basicAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500">GST Amount</p>
                  <p className="text-sm font-bold text-slate-900">{formatCurrency(invoice.gstAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Total Invoice Amount</p>
                  <p className="text-sm font-bold text-blue-700">{formatCurrency(invoice.totalInvoiceAmount)}</p>
                </div>
                <div>
                  <p className="text-slate-500">Invoice Date</p>
                  <p className="text-sm font-semibold text-slate-800">{formatDisplayDate(invoice.invoiceDate) || '—'}</p>
                </div>
              </div>
            </div>

            {/* Address & Terms */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Billing & Shipping Address</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs">
                <div>
                  <p className="font-semibold text-slate-700 mb-1">Billing Address</p>
                  <p className="text-slate-600 whitespace-pre-wrap rounded-lg bg-slate-50 p-2.5 border border-slate-100">{invoice.billingAddress || '—'}</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-700 mb-1">Shipping Address</p>
                  <p className="text-slate-600 whitespace-pre-wrap rounded-lg bg-slate-50 p-2.5 border border-slate-100">{invoice.shippingAddress || '—'}</p>
                </div>
              </div>
            </div>

            {/* Invoice Items Table */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200 bg-slate-50">
                <h2 className="text-sm font-bold text-slate-900">Invoice Line Items ({items.length})</h2>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5">Part No</th>
                    <th className="px-4 py-2.5">Description</th>
                    <th className="px-4 py-2.5 text-right">Qty</th>
                    <th className="px-4 py-2.5 text-right">Unit Price</th>
                    <th className="px-4 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {items.map((i) => (
                    <tr key={i.invoiceItemId || i.partNo}>
                      <td className="px-4 py-2.5 font-mono font-medium text-slate-900">{i.partNo}</td>
                      <td className="px-4 py-2.5">{i.description || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-semibold">{i.quantity}</td>
                      <td className="px-4 py-2.5 text-right">{formatCurrency(i.unitPrice)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-slate-900">{formatCurrency(i.totalAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Timeline Column */}
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">Order History Timeline</h2>
              <TrackerTimeline timeline={timeline} layout="vertical" />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
