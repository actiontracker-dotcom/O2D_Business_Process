'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search, ArrowLeft, RefreshCw, AlertCircle, Eye, Package, FileText, CheckCircle2, Clock,
  XCircle, Truck, PackageCheck, CreditCard, ClipboardList, ShieldAlert, Plus, Pencil, Trash2, FileDown, Printer, X, ExternalLink, AlertTriangle, ArrowRightLeft, Building2, Send
} from 'lucide-react';
import { generateInvoicePdf } from '@/lib/pdf/generateInvoicePdf';
import { generateQuotationPdf } from '@/lib/pdf/generateQuotationPdf';
import { TableSkeleton } from '@/components/ui/States';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/hooks/useSession';
import { useAppShell } from '@/components/layout/AppShell';
import {
  LIFECYCLE, LIFECYCLE_BADGE_CLASS, normalizeLifecycle, moduleCanAct, isTerminal, INVOICEABLE_STATUSES, PRE_INVOICE_STATUSES, isInvoiceEligibleForPayment
} from '@/lib/orders/orderLifecycle';
import TrackerTimeline from './TrackerTimeline';
import TransferReservationModal from './TransferReservationModal';
import FulfillmentPanel from '@/components/partialDeliver/FulfillmentPanel';
import { TRANSPORT_PAY_BY_OPTIONS, serializeTransporter } from '@/lib/dispatch/transportMeta.mjs';

const FULFILLMENT_BADGE = {
  'Full Stock': 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'Partial Stock': 'bg-amber-50 text-amber-700 ring-amber-200',
  'Material Required': 'bg-rose-50 text-rose-700 ring-rose-200',
  Pending: 'bg-slate-50 text-slate-600 ring-slate-200',
};

function statusBadgeClass(status) {
  return LIFECYCLE_BADGE_CLASS[status] || 'bg-slate-100 text-slate-600 ring-slate-200';
}

function fulfillmentBadgeClass(type) {
  return FULFILLMENT_BADGE[type] || 'bg-slate-50 text-slate-600 ring-slate-200';
}

export default function OrderDetailPageClient({ orderId, titlePrefix = 'Order Details' }) {
  const router = useRouter();
  const sessionUser = useSession();
  const { setTitle } = useAppShell();

  const [orderDetail, setOrderDetail] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Workflow actions state
  const [actionLoading, setActionLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');

  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [selectedTransferItem, setSelectedTransferItem] = useState(null);

  // Modal Dialog States
  const [showSendToPaymentModal, setShowSendToPaymentModal] = useState(false);
  const [showVerifyPaymentModal, setShowVerifyPaymentModal] = useState(false);
  const [showCompleteDispatchModal, setShowCompleteDispatchModal] = useState(false);
  const [showCompleteDeliveryModal, setShowCompleteDeliveryModal] = useState(false);

  // Add & Remove Item States
  const [showAddItemModal, setShowAddItemModal] = useState(false);
  const [inventorySearch, setInventorySearch] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searchingInventory, setSearchingInventory] = useState(false);
  const [selectedInventoryPart, setSelectedInventoryPart] = useState(null);
  const [addItemQty, setAddItemQty] = useState('1');
  const [addItemModalError, setAddItemModalError] = useState('');
  const [addItemModalSubmitting, setAddItemModalSubmitting] = useState(false);
  const [itemToDelete, setItemToDelete] = useState(null);

  // Modal Form Inputs
  const [paymentForm, setPaymentForm] = useState({ paymentAmount: '', paymentMode: 'Bank Transfer', transactionReference: '', bank: '', remark: '' });
  const [verifyPaymentForm, setVerifyPaymentForm] = useState({ paymentMode: '', transactionReference: '', bank: '', remark: '' });
  const [dispatchForm, setDispatchForm] = useState({ transporter: '', vehicleNumber: '', lrNumber: '', dispatchAddress: '', remark: '' });
  const [deliveryForm, setDeliveryForm] = useState({ receivedBy: '', receiverContact: '', podNumber: '', podFile: '', remark: '' });

  useEffect(() => {
    if (orderDetail?.order?.customerName) {
      setTitle(`${titlePrefix}: ${orderDetail.order.customerName}`);
    }
  }, [orderDetail?.order?.customerName, titlePrefix, setTitle]);

  const loadAllData = useCallback(async ({ fresh = false, silent = false } = {}) => {
    if (!orderId) return;
    if (!silent) {
      setLoading(true);
    }
    setError(null);
    try {
      const qs = fresh ? '?fresh=1' : '';
      const [detailRes, timelineRes] = await Promise.all([
        fetch(`/api/orders/${orderId}${qs}`, { cache: 'no-store' }),
        fetch(`/api/orders/${orderId}/timeline${qs}`, { cache: 'no-store' }).catch(() => null),
      ]);

      const detailJson = await detailRes.json();
      if (!detailRes.ok) throw new Error(detailJson.error || 'Failed to load order details');

      setOrderDetail(detailJson.data);

      if (timelineRes && timelineRes.ok) {
        const timelineJson = await timelineRes.json();
        setTimeline(timelineJson.data);
      }
    } catch (err) {
      if (!silent) {
        setError(err.message);
      } else {
        setActionError(err.message);
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [orderId]);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  // Back button handler
  const handleBack = () => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/orders');
    }
  };

  const handleCancelOrder = async () => {
    if (!window.confirm(`Are you sure you want to cancel Order ${orderId}?`)) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to cancel order');
      setActionMessage('Order cancelled successfully.');
      loadAllData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  async function sendToAccounts(orderId) {
    setActionLoading(true);
    setActionError('');
    try {
      const res = await fetch('/api/accounts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({orderId,action:'send'})});
      const json = await res.json();
      if(!res.ok) throw new Error(json.error);
      await loadAllData({fresh:true,silent:true});
    } catch(e) { setActionError(e.message); } finally { setActionLoading(false); }
  }

  const handleCreateMR = async () => {
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch('/api/material-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create material request');
      setActionMessage(`Material Request ${json.mrId} created successfully.`);
      loadAllData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleRecheckOrderStock = async () => {
    if (actionLoading) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/recheck-stock`, {
        method: 'POST',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to check stock');
      setActionMessage('Stock checked against live Inventory. Available / Short quantities updated.');
      await loadAllData({ fresh: true });
    } catch (err) {
      setActionError(err.message || 'Failed to check stock');
    } finally {
      setActionLoading(false);
    }
  };

  // Combined Material Required workflow:
  // Step 1: Create (or reuse/update) Material Request via existing API.
  // Step 2: Only after MR creation succeeds, open the prefilled Order to Company form.
  const handleCreateMRAndPurchaseOrder = async () => {
    if (actionLoading) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    let navigating = false;
    try {
      const res = await fetch('/api/material-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      const json = await res.json().catch(() => ({}));
      const targetMrId = json.mrId || json.existingMRId;

      if (!res.ok || !targetMrId) {
        throw new Error(json.error || 'Failed to create material request');
      }

      navigating = true;
      router.push(`/orders/material-requests/${encodeURIComponent(targetMrId)}?prefill=1`);
    } catch (err) {
      setActionError(err.message || 'Failed to create material request');
    } finally {
      if (!navigating) {
        setActionLoading(false);
      }
    }
  };

  // Order to Company Selection & Submit Handlers
  const [selectedItemIds, setSelectedItemIds] = useState(new Set());
  const [partialSelectionActive, setPartialSelectionActive] = useState(false);
  const [showPartialSubmit, setShowPartialSubmit] = useState(false);
  const [partialEligibleIds, setPartialEligibleIds] = useState(new Set());
  const handlePartialDeliverSubmit = async () => {
    if (!selectedItemIds.size) return;
    setShowPartialSubmit(false);
    setActionError('');
    setActionLoading(true);
    try {
      const response = await fetch(`/api/fulfillment?orderId=${encodeURIComponent(orderId)}`, { cache: 'no-store' });
      const preview = await response.json();
      if (!response.ok) throw Error(preview.error || 'Could not check available fulfillment quantities');

      const eligibleItems = (preview.orders?.[0]?.items || []);
      const eligible = new Set(eligibleItems.filter(item => Number(item.eligibleInvoiceQty) > 0).map(item => item.orderItemId));

      for (const id of selectedItemIds) {
        const itemInfo = items.find(i => i.orderItemId === id);
        const partName = itemInfo ? itemInfo.partNo : id;
        const reqQty = itemInfo ? (itemInfo.orderedQty || itemInfo.requiredQty || 1) : 1;
        if ((itemInfo?.deliveredQty || 0) >= reqQty) {
          throw Error(`Part "${partName}" has already been fully delivered (${itemInfo.deliveredQty}/${reqQty}). Select only unbilled available items.`);
        }
        if ((itemInfo?.invoicedQty || 0) >= reqQty) {
          throw Error(`Part "${partName}" has already been invoiced (${itemInfo.invoicedQty}/${reqQty}). Select only unbilled available items.`);
        }
        if (!eligible.has(id)) {
          throw Error(`Part "${partName}" has no reserved quantity ready for partial delivery. Select only available items.`);
        }
      }

      setPartialEligibleIds(eligible);
      setPartialSelectionActive(true);
      setShowPartialSubmit(true);
      setTimeout(() => document.getElementById('partial-submit')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
    } catch (error) { setActionError(error.message); }
    finally { setActionLoading(false); }
  };

  const handleToggleSelectItem = (orderItemId) => {
    setShowPartialSubmit(false);
    setPartialSelectionActive(false);
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderItemId)) {
        next.delete(orderItemId);
      } else {
        next.add(orderItemId);
      }
      return next;
    });
  };

  const handleToggleSelectAllItems = () => {
    if (!items || items.length === 0) return;
    setShowPartialSubmit(false);
    setPartialSelectionActive(false);
    const allIds = items.filter(i => {
      const reqQty = i.orderedQty || i.requiredQty || 1;
      const isFullyFulfilled = (i.invoicedQty || 0) >= reqQty || (i.deliveredQty || 0) >= reqQty;
      return !isFullyFulfilled && (!partialSelectionActive || partialEligibleIds.has(i.orderItemId));
    }).map((i) => i.orderItemId).filter(Boolean);

    if (selectedItemIds.size >= allIds.length && allIds.length > 0) {
      setSelectedItemIds(new Set());
    } else {
      setSelectedItemIds(new Set(allIds));
    }
  };

  const handleOrderToCompanySubmit = async () => {
    if (selectedItemIds.size === 0) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const itemIdsArray = Array.from(selectedItemIds);
      const res = await fetch(`/api/orders/${orderId}/order-to-company`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemIds: itemIdsArray }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to submit items to Company');
      setActionMessage(json.message || `${json.submittedCount || itemIdsArray.length} item(s) submitted to Company successfully.`);
      setSelectedItemIds(new Set());
      loadAllData();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  // Workflow Transition Handlers
  const handleSendToPaymentSubmit = async (e) => {
    e.preventDefault();
    if (!invoice?.invoiceId) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const recAmt = Number(paymentForm.paymentAmount);
      const res = await fetch(`/api/invoices/${invoice.invoiceId}/send-to-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment: recAmt > 0 ? {
            paymentAmount: recAmt,
            paymentMode: paymentForm.paymentMode || 'Bank Transfer',
            transactionReference: paymentForm.transactionReference,
            bank: paymentForm.bank,
            remark: paymentForm.remark,
          } : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to send invoice to payment');
      setActionMessage(`Invoice ${invoice.invoiceNumber || invoice.invoiceId} sent to Payment successfully.`);
      setShowSendToPaymentModal(false);
      await loadAllData({ fresh: true, silent: true });
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleVerifyPaymentSubmit = async (e) => {
    e.preventDefault();
    if (!payment?.paymentId) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const verifier = sessionUser?.user?.fullName || sessionUser?.user?.username || 'Admin';
      const res = await fetch(`/api/payments/${payment.paymentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: {
            'Payment Status': 'Verified',
            'Payment Mode': verifyPaymentForm.paymentMode || payment.paymentMode || '',
            'Transaction Reference': verifyPaymentForm.transactionReference || payment.transactionReference || '',
            'Bank': verifyPaymentForm.bank || payment.bank || '',
            'Verified By': verifier,
            'Remark': verifyPaymentForm.remark || payment.remark || '',
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to verify payment');
      setActionMessage(`Payment ${payment.paymentId} verified successfully by ${verifier}. Order moved to Dispatch.`);
      setShowVerifyPaymentModal(false);
      await loadAllData({ fresh: true, silent: true });
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCompleteDispatchSubmit = async (e) => {
    e.preventDefault();
    if (!dispatch?.dispatchId) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const verifier = sessionUser?.user?.fullName || sessionUser?.user?.username || 'Admin';
      const res = await fetch(`/api/dispatch/${dispatch.dispatchId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: {
            'Dispatch Status': 'Completed',
            'Transporter': serializeTransporter({
              name: dispatchForm.transporter || dispatch.transporter || '',
              payBy: dispatchForm.transportPayBy || dispatch.transportPayBy || '',
              amount: dispatchForm.transportAmount !== '' ? dispatchForm.transportAmount : dispatch.transportAmount,
            }),
            'Vehicle Number': dispatchForm.vehicleNumber || dispatch.vehicleNumber || '',
            'LR Number': dispatchForm.lrNumber || dispatch.lrNumber || '',
            'Dispatch Address': dispatchForm.dispatchAddress || dispatch.dispatchAddress || '',
            'Approved By': verifier,
            'Remark': dispatchForm.remark || dispatch.remark || '',
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to complete dispatch');
      setActionMessage(`Dispatch ${dispatch.dispatchNumber || dispatch.dispatchId} completed successfully by ${verifier}. Order moved to Delivery.`);
      setShowCompleteDispatchModal(false);
      await loadAllData({ fresh: true, silent: true });
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleCompleteDeliverySubmit = async (e) => {
    e.preventDefault();
    if (!delivery?.deliveryId) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const verifier = sessionUser?.user?.fullName || sessionUser?.user?.username || 'Admin';
      const res = await fetch(`/api/delivery/${delivery.deliveryId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: {
            'Delivery Status': 'Completed',
            'Received By': deliveryForm.receivedBy || delivery.receivedBy || '',
            'Receiver Contact': deliveryForm.receiverContact || delivery.receiverContact || '',
            'POD Number': deliveryForm.podNumber || delivery.podNumber || '',
            'POD File': deliveryForm.podFile || delivery.podFile || '',
            'Verified By': verifier,
            'Delivery Remark': deliveryForm.remark || delivery.deliveryRemark || '',
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to complete delivery');
      setActionMessage(`Delivery ${delivery.deliveryId} completed successfully by ${verifier}. Order marked as Delivered.`);
      setShowCompleteDeliveryModal(false);
      await loadAllData({ fresh: true, silent: true });
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const order = orderDetail?.order;
  const items = orderDetail?.items || [];
  const summary = orderDetail?.summary;
  const invoice = orderDetail?.invoice;
  const materialRequest = orderDetail?.materialRequest;
  const payment = orderDetail?.payment;
  const dispatch = orderDetail?.dispatch;
  const delivery = orderDetail?.delivery;

  const orderScope = useMemo(() => {
    try {
      const raw = order?.accountsApprovalScope || order?.accounts_approval_scope || (summary?.scope ? JSON.stringify(summary.scope) : null);
      return raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
    } catch {
      return null;
    }
  }, [order?.accountsApprovalScope, order?.accounts_approval_scope, summary?.scope]);

  const scopeItemIds = useMemo(() => {
    if (!orderScope?.items || !Array.isArray(orderScope.items)) return new Set();
    return new Set(orderScope.items.map(i => i.id));
  }, [orderScope]);

  const invoicesList = orderDetail?.invoices || (orderDetail?.invoice ? [orderDetail.invoice] : []);
  const paymentsList = orderDetail?.payments || (orderDetail?.payment ? [orderDetail.payment] : []);
  const dispatchesList = orderDetail?.dispatches || (orderDetail?.dispatch ? [orderDetail.dispatch] : []);
  const deliveriesList = orderDetail?.deliveries || (orderDetail?.delivery ? [orderDetail.delivery] : []);

  const totalInvoicedAmount = invoicesList.reduce((sum, inv) => sum + (Number(inv.totalInvoiceAmount) || 0), 0);

  const formatRemarkText = (raw) => {
    if (!raw) return '';
    const str = String(raw).trim();
    if (!str) return '';
    if (str.startsWith('{') && str.endsWith('}')) {
      try {
        const parsed = JSON.parse(str);
        if (parsed && typeof parsed === 'object') {
          if (parsed.reason && String(parsed.reason).trim()) return String(parsed.reason).trim();
          if (parsed.note && String(parsed.note).trim()) return String(parsed.note).trim();
          if (parsed.scopeId) return 'Partial batch payment';
          return '';
        }
      } catch {
        return str;
      }
    }
    return str;
  };

  const totalPaidAmount = paymentsList.reduce((sum, p) => {
    if (p.paymentStatus?.toLowerCase() === 'verified' || p.paymentStatus?.toLowerCase() === 'cleared') {
      return sum + (p.paymentAmount || 0);
    }
    return sum;
  }, 0);

  const currentStatus = normalizeLifecycle(order?.orderStatus || '');
  const isCancelled = currentStatus === LIFECYCLE.CANCELLED;
  const isDelivered = currentStatus === LIFECYCLE.DELIVERED || currentStatus === LIFECYCLE.CLOSED;

  const hasMaterialShortage =
    Boolean(summary?.hasShortage) ||
    Boolean(order?.hasShortage) ||
    currentStatus === LIFECYCLE.MATERIAL_REQUIRED ||
    order?.orderStatus === 'Material Required' ||
    items.some((i) => (i.shortQty && i.shortQty > 0) || i.stockStatus === 'Stock Not Available');

  // Permissions check
  const canSendToPayment = moduleCanAct('sendToPayment', sessionUser);
  const canVerifyPayment = moduleCanAct('verifyPayment', sessionUser);
  const canCompleteDispatch = moduleCanAct('completeDispatch', sessionUser);
  const canCompleteDelivery = moduleCanAct('completeDelivery', sessionUser);

  const openSendToPaymentModal = () => {
    setPaymentForm({
      paymentAmount: invoice?.totalInvoiceAmount || 0,
      paymentMode: 'Bank Transfer',
      transactionReference: '',
      bank: '',
      remark: '',
    });
    setShowSendToPaymentModal(true);
  };

  const handleDownloadPdf = () => {
    if (!invoice) return;
    generateInvoicePdf(invoice, order || {}, items || []);
  };

  const handleDownloadQuotationPdf = async () => {
    if (!order) return;
    try {
      setActionLoading(true);
      setActionError('');
      await generateQuotationPdf(order, items || [], orderDetail?.customer || {});
    } catch (err) {
      console.error('Error generating quotation PDF:', err);
      setActionError('Failed to generate quotation PDF: ' + err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handlePrintQuotationPdf = async () => {
    if (!order) return;
    try {
      setActionLoading(true);
      setActionError('');
      await generateQuotationPdf(order, items || [], orderDetail?.customer || {}, { print: true });
    } catch (err) {
      console.error('Error printing quotation PDF:', err);
      setActionError('Failed to print quotation PDF: ' + err.message);
    } finally {
      setActionLoading(false);
    }
  };

  // Add Item Inventory Search Handler
  useEffect(() => {
    if (!showAddItemModal || !inventorySearch || inventorySearch.trim().length < 2) {
      setSearchResults([]);
      setSearchingInventory(false);
      return;
    }
    const timer = setTimeout(async () => {
      setSearchingInventory(true);
      try {
        const res = await fetch(`/api/inventory?search=${encodeURIComponent(inventorySearch.trim())}&pageSize=15`);
        const json = await res.json();
        if (res.ok) {
          setSearchResults(json.data || []);
        } else {
          setSearchResults([]);
        }
      } catch (err) {
        console.error('Failed to search inventory:', err);
        setSearchResults([]);
      } finally {
        setSearchingInventory(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [showAddItemModal, inventorySearch]);

  const openAddItemModal = () => {
    setInventorySearch('');
    setSearchResults([]);
    setSelectedInventoryPart(null);
    setAddItemQty('1');
    setAddItemModalError('');
    setShowAddItemModal(true);
  };

  const handleAddItemSubmit = async (e) => {
    e.preventDefault();
    if (!selectedInventoryPart) {
      setAddItemModalError('Please search and select a product from inventory.');
      return;
    }
    const qty = Number(addItemQty);
    if (!qty || qty <= 0) {
      setAddItemModalError('Please enter a valid positive required quantity.');
      return;
    }
    setAddItemModalSubmitting(true);
    setAddItemModalError('');
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ partNo: selectedInventoryPart.partNo, requiredQty: qty }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to add item');

      setShowAddItemModal(false);
      setActionMessage(`Part "${selectedInventoryPart.partNo}" added successfully to Order ${orderId}.`);
      await loadAllData();
    } catch (err) {
      setAddItemModalError(err.message);
    } finally {
      setAddItemModalSubmitting(false);
    }
  };

  const handleOpenDeleteItemModal = (item) => {
    setActionError('');
    setActionMessage('');
    const invoiced = Number(item.invoicedQty || 0);
    const dispatched = Number(item.dispatchedQty || 0);
    const delivered = Number(item.deliveredQty || 0);

    if (invoiced > 0 || dispatched > 0 || delivered > 0) {
      const reasons = [];
      if (invoiced > 0) reasons.push(`${invoiced} invoiced`);
      if (dispatched > 0) reasons.push(`${dispatched} dispatched`);
      if (delivered > 0) reasons.push(`${delivered} delivered`);
      setActionError(`Cannot delete Part "${item.partNo}": ${reasons.join(', ')}. Existing transaction history must be preserved.`);
      return;
    }
    setItemToDelete(item);
  };

  const handleConfirmDeleteItem = async () => {
    if (!itemToDelete) return;
    setActionLoading(true);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`/api/orders/${orderId}/items/${itemToDelete.orderItemId}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to remove item');

      const deletedPart = itemToDelete.partNo;
      setItemToDelete(null);
      setActionMessage(`Part "${deletedPart}" removed successfully from Order ${orderId}.`);
      await loadAllData();
    } catch (err) {
      setActionError(err.message);
      setItemToDelete(null);
    } finally {
      setActionLoading(false);
    }
  };

  // Populate modals on opening
  const openVerifyPaymentModal = () => {
    setVerifyPaymentForm({
      paymentMode: payment?.paymentMode || 'Bank Transfer',
      transactionReference: payment?.transactionReference || '',
      bank: payment?.bank || '',
      remark: payment?.remark || '',
    });
    setShowVerifyPaymentModal(true);
  };

  const openCompleteDispatchModal = () => {
    setDispatchForm({
      transporter: dispatch?.transporter || '',
      transportPayBy: dispatch?.transportPayBy || '',
      transportAmount: dispatch?.transportAmount != null ? String(dispatch.transportAmount) : '',
      vehicleNumber: dispatch?.vehicleNumber || '',
      lrNumber: dispatch?.lrNumber || '',
      dispatchAddress: dispatch?.dispatchAddress || order?.billingAddress || '',
      remark: dispatch?.remark || '',
    });
    setShowCompleteDispatchModal(true);
  };

  const openCompleteDeliveryModal = () => {
    setDeliveryForm({
      receivedBy: delivery?.receivedBy || '',
      receiverContact: delivery?.receiverContact || '',
      podNumber: delivery?.podNumber || '',
      podFile: delivery?.podFile || '',
      remark: delivery?.deliveryRemark || '',
    });
    setShowCompleteDeliveryModal(true);
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Section: Back Button & Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ArrowLeft size={16} /> Back
          </button>
          <div>
            <div className="flex items-center gap-2">
              {loading ? (
                <div className="h-6 w-56 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              ) : (
                <>
                  <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                    Order: {order?.orderNumber || order?.customerPoNo || orderId}
                  </h1>
                  {order && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', statusBadgeClass(order.orderStatus))}>
                        {(PRE_INVOICE_STATUSES.has(currentStatus) && currentStatus !== LIFECYCLE.ORDER_TO_COMPANY && !summary?.hasShortage) ? 'Available' : order.orderStatus}
                      </span>
                      {orderScope && orderScope.status && (
                        <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset shadow-sm',
                          orderScope.status === 'Pending Verification' ? 'bg-violet-100 text-violet-800 ring-violet-300 border border-violet-300 dark:bg-violet-950 dark:text-violet-300' :
                          orderScope.status === 'Approved' ? 'bg-blue-100 text-blue-800 ring-blue-300 border border-blue-300 dark:bg-blue-950 dark:text-blue-300' :
                          orderScope.status === 'On Hold' ? 'bg-amber-100 text-amber-800 ring-amber-300 border border-amber-300 dark:bg-amber-950 dark:text-amber-300' : 'bg-slate-100 text-slate-800 ring-slate-300'
                        )}
                        title={`Accounts Approval Scope ID: ${orderScope.id || 'N/A'}`}
                        >
                          <Send size={12} />
                          {orderScope.status === 'Pending Verification' ? `Partial Deliver Submitted (Pending Accounts: ${formatCurrency(orderScope.total)})` :
                           orderScope.status === 'Approved' ? `Accounts Approved for Partial Deliver (${formatCurrency(orderScope.total)})` :
                           orderScope.status === 'On Hold' ? `Partial Scope On Hold (${formatCurrency(orderScope.total)})` : `Partial Scope: ${orderScope.status}`}
                        </span>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
            {loading ? (
              <div className="mt-1 h-3.5 w-64 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Customer: <span className="font-medium text-slate-800 dark:text-slate-200">{order?.customerName || '—'}</span> ·
                Order Date: <span className="font-medium text-slate-800 dark:text-slate-200">{formatDisplayDate(order?.orderDate) || '—'}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!loading && order && (
            <>
              <button
                type="button"
                onClick={handlePrintQuotationPdf}
                disabled={actionLoading}
                className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 hover:text-blue-600 transition-colors disabled:opacity-50 cursor-pointer dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-700"
                title="Print Quotation"
              >
                <Printer size={14} className="text-blue-600 dark:text-blue-400" /> Print Quotation
              </button>
              <button
                type="button"
                onClick={handleDownloadQuotationPdf}
                disabled={actionLoading}
                className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors disabled:opacity-50 cursor-pointer"
                title="Download Quotation PDF"
              >
                <FileDown size={14} /> Download Quotation
              </button>
            </>
          )}
          {!loading && !isCancelled && !isDelivered && (
            <button
              type="button"
              onClick={handleCancelOrder}
              disabled={actionLoading}
              className="flex items-center gap-1.5 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 shadow-sm hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-400 dark:hover:bg-rose-900/50 cursor-pointer"
            >
              <XCircle size={14} /> Cancel Order
            </button>
          )}
        </div>
      </div>

      {/* Action Messages */}
      {actionMessage && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs font-medium text-emerald-800 flex items-center justify-between dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-300">
          <span>{actionMessage}</span>
          <button type="button" onClick={() => setActionMessage('')}><XCircle size={14} /></button>
        </div>
      )}
      {actionError && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs font-medium text-rose-800 flex items-center justify-between dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-300">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError('')}><XCircle size={14} /></button>
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
          <AlertCircle size={24} className="mx-auto mb-2 text-rose-600 dark:text-rose-400" />
          <p className="font-semibold">{error}</p>
          <button
            type="button"
            onClick={loadAllData}
            className="mt-3 rounded-lg bg-white border border-rose-200 px-4 py-1.5 text-xs font-medium text-rose-700 shadow-sm hover:bg-rose-100 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
          >
            Retry
          </button>
        </div>
      ) : order ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main Content Area (2 cols) */}
          <div className="lg:col-span-2 space-y-6">
            {/* Financials & Overview Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Order Value</p>
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{formatCurrency(order.orderValue)}</p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">GST Amount</p>
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{formatCurrency(order.gstAmount)}</p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Amount</p>
                <p className="text-sm font-bold text-blue-700 dark:text-blue-400">{formatCurrency(order.totalOrderAmount)}</p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Quotation No</p>
                <p className="text-sm font-bold text-slate-800 dark:text-slate-200 font-mono">{order.quotationNo || '—'}</p>
              </div>
            </div>

            {/* Customer & Company Details */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">Customer & Company Details</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs">
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Customer Name</p>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">{order.customerName || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Division / Company</p>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">{order.division || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Sales Person / Assigned To</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{order.salesPerson || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Source of Enquiry</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{order.sourceOfEnquiry || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Payment Terms</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{order.paymentTerms || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Terms of Delivery</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{order.termsOfDelivery || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Expected Delivery Date</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{formatDisplayDate(order.expectedDeliveryDate) || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-slate-400">Order Remark</p>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{order.orderRemark || '—'}</p>
                </div>
              </div>
            </div>

            {/* Customer Payment Outstanding Summary Card */}
            {order.customerOutstandingSummary && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-500" />
                    Customer Payment Outstanding Summary
                  </h2>
                  <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', order.customerOutstandingSummary.previousOutstanding > 0 ? 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-400' : 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400')}>
                    {order.customerOutstandingSummary.previousOutstanding > 0 ? `${formatCurrency(order.customerOutstandingSummary.previousOutstanding)} Previous Outstanding` : 'Payment Clear'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div className="bg-amber-50/70 p-3 rounded-lg border border-amber-200/80 dark:bg-amber-950/30 dark:border-amber-900/60">
                    <p className="text-amber-800 dark:text-amber-300 font-semibold">Previous Outstanding</p>
                    <p className="text-base font-bold text-amber-900 dark:text-amber-200 mt-1">
                      {formatCurrency(order.customerOutstandingSummary.previousOutstanding)}
                    </p>
                    <p className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5">
                      From {order.customerOutstandingSummary.unpaidCount} previous unpaid order(s)
                    </p>
                  </div>

                  <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 dark:bg-slate-800/50 dark:border-slate-800">
                    <p className="text-slate-600 dark:text-slate-300 font-semibold">Current Order Outstanding</p>
                    <p className="text-base font-bold text-slate-900 dark:text-slate-100 mt-1">
                      {formatCurrency(order.customerOutstandingSummary.currentOrderOutstanding)}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Order ID: {order.orderId}
                    </p>
                  </div>

                  <div className="bg-rose-50/80 p-3 rounded-lg border border-rose-200 dark:bg-rose-950/40 dark:border-rose-900">
                    <p className="text-rose-800 dark:text-rose-300 font-bold">Total Customer Outstanding</p>
                    <p className="text-base font-bold text-rose-900 dark:text-rose-200 mt-1">
                      {formatCurrency(order.customerOutstandingSummary.totalCustomerOutstanding)}
                    </p>
                    <p className="text-[10px] text-rose-700 dark:text-rose-400 mt-0.5">
                      Cumulative across all customer orders
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Stock Availability Headline Banner */}
            {(() => {
              const stockTransferItems = items.filter((i) => i.stockStatus === 'Stock Transfer Required');
              const stockNotAvailableItems = items.filter((i) => i.stockStatus === 'Stock Not Available');
              const stockCheckPendingItems = items.filter((i) => i.stockStatus === 'Stock Check Pending');

              if (stockTransferItems.length > 0) {
                return (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 shadow-sm dark:border-amber-800/80 dark:bg-amber-950/40 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="p-2 bg-amber-100 rounded-lg text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 shrink-0 mt-0.5">
                          <AlertTriangle className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-amber-900 dark:text-amber-100 flex items-center gap-2">
                            <span>STOCK TRANSFER REQUIRED</span>
                            <span className="text-xs font-normal text-amber-700 dark:text-amber-300">
                              ({stockTransferItems.length} product(s) reserved for other orders)
                            </span>
                          </h3>
                          <p className="text-xs text-amber-800 dark:text-amber-200 mt-1">
                            This product is currently available in inventory but the available stock has already been reserved for another order.
                            Stock will become available for this order only after the required stock is transferred or authorized allocation is completed.
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          setSelectedTransferItem(stockTransferItems[0]);
                          setTransferModalOpen(true);
                        }}
                        className="px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold shadow-sm transition flex items-center gap-1.5 shrink-0"
                      >
                        <ArrowRightLeft className="w-4 h-4" />
                        <span>Transfer Reserved Stock</span>
                      </button>
                    </div>

                    <div className="divide-y divide-amber-200/60 dark:divide-amber-800/60 pt-1">
                      {stockTransferItems.map((item) => (
                        <div key={item.orderItemId || item.partNo} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div>
                            <span className="font-mono font-bold text-amber-950 dark:text-amber-100">{item.partNo}</span>
                            <span className="text-amber-800 dark:text-amber-300 ml-2">{item.description || '—'}</span>
                          </div>
                          <div className="flex items-center gap-4 text-xs font-medium text-amber-900 dark:text-amber-200">
                            <span>Required Qty: <b>{item.requiredQty || item.orderedQty}</b></span>
                            <span>Physical Stock: <b>{item.physicalStock}</b></span>
                            <span>Reserved for Other Orders: <b className="text-amber-700 dark:text-amber-400">{item.reservedOtherOrders}</b></span>
                            <span>Free Stock: <b>{item.freeStock}</b></span>
                            <span>Shortage Qty: <b className="text-rose-700 dark:text-rose-400">{item.shortQty}</b></span>
                            <button
                              onClick={() => {
                                setSelectedTransferItem(item);
                                setTransferModalOpen(true);
                              }}
                              className="text-amber-700 hover:text-amber-900 dark:hover:text-amber-100 underline font-semibold text-[11px]"
                            >
                              Transfer Stock
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              }

              if (stockNotAvailableItems.length > 0) {
                return (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 shadow-sm dark:border-rose-900 dark:bg-rose-950/40 text-xs flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200 rounded-lg shrink-0">
                        <XCircle className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="font-bold text-rose-900 dark:text-rose-200">Stock Not Available</h3>
                        <p className="text-rose-700 dark:text-rose-300 mt-0.5">
                          Required inventory quantity for {stockNotAvailableItems.length} product(s) is physically unavailable in the warehouse. Material Request required for procurement.
                        </p>
                      </div>
                    </div>
                    {currentStatus !== LIFECYCLE.MATERIAL_REQUIRED && (
                      !materialRequest ? (
                        <button
                          type="button"
                          onClick={handleCreateMR}
                          disabled={actionLoading}
                          className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-purple-600 text-white px-3.5 py-2 text-xs font-semibold shadow-sm hover:bg-purple-700 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <ClipboardList size={14} /> Create Material Request (Order Material)
                        </button>
                      ) : (
                        <a
                          href={`/orders/material-requests/${encodeURIComponent(materialRequest.mrId)}`}
                          className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-purple-600 text-white px-3.5 py-2 text-xs font-semibold shadow-sm hover:bg-purple-700 transition-colors cursor-pointer"
                        >
                          <ClipboardList size={14} /> View Material Request ({materialRequest.mrId})
                        </a>
                      )
                    )}
                  </div>
                );
              }

              if (stockCheckPendingItems.length > 0) {
                return (
                  <div className="rounded-xl border border-slate-300 bg-slate-50 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 text-xs flex items-center gap-3">
                    <div className="p-2 bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300 rounded-lg shrink-0">
                      <RefreshCw className="w-5 h-5 animate-spin" />
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-900 dark:text-slate-100">Stock Check Pending</h3>
                      <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                        Stock allocation for this order is currently pending verification.
                      </p>
                    </div>
                  </div>
                );
              }

              return null;
            })()}

            {/* Order Items Table */}
            <div id="order-items-section" className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
              <div className="p-4 border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Order Items ({items.length})</h2>
                  {!isCancelled && (
                    <button
                      type="button"
                      onClick={openAddItemModal}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors cursor-pointer"
                    >
                      <Plus size={14} /> Add Item
                    </button>
                  )}
                  {selectedItemIds.size > 0 && !partialSelectionActive && !isCancelled && currentStatus !== LIFECYCLE.MATERIAL_REQUIRED && (
                    <button
                      type="button"
                      onClick={handleOrderToCompanySubmit}
                      disabled={actionLoading}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-violet-700 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <Building2 size={14} /> Order to Company ({selectedItemIds.size} selected)
                    </button>
                  )}
                  {selectedItemIds.size > 0 && !isCancelled && !isDelivered && (
                    <button type="button" onClick={handlePartialDeliverSubmit} disabled={actionLoading} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50">
                      <Package size={14} /> Partial Deliver ({selectedItemIds.size} selected)
                    </button>
                  )}
                </div>
                {summary && (
                  <div className="flex items-center gap-3 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Req: <b className="text-slate-900 dark:text-slate-100">{summary.totalRequired}</b></span>
                    <span className="text-emerald-700 dark:text-emerald-400">Avail: <b className="text-emerald-700 dark:text-emerald-400">{summary.totalAvailable}</b></span>
                    <span className="text-rose-700 dark:text-rose-400">Short: <b className="text-rose-700 dark:text-rose-400">{summary.totalShort}</b></span>
                  </div>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 border-b border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
                    <tr>
                      {!isCancelled && !isDelivered && (
                        <th className="px-2.5 py-2.5 text-center w-8">
                          <input
                            type="checkbox"
                            checked={selectedItemIds.size > 0 && selectedItemIds.size >= items.filter(i => !partialSelectionActive || partialEligibleIds.has(i.orderItemId)).length}
                            onChange={handleToggleSelectAllItems}
                            className="rounded border-slate-300 text-violet-600 focus:ring-violet-500 cursor-pointer dark:border-slate-700 dark:bg-slate-900"
                            title="Select all items"
                          />
                        </th>
                      )}
                      <th className="px-3 py-2.5">Part No</th>
                      <th className="px-3 py-2.5">Description</th>
                      <th className="px-3 py-2.5 text-left">Req Qty</th>
                      <th className="px-3 py-2.5 text-left">Avail Qty</th>
                      <th className="px-3 py-2.5 text-left">Short Qty</th>
                      <th className="px-3 py-2.5 text-left">Invoiced</th>
                      <th className="px-3 py-2.5 text-left">Dispatched</th>
                      <th className="px-3 py-2.5 text-left">Delivered</th>
                      <th className="px-3 py-2.5">Fulfillment</th>
                      <th className="px-3 py-2.5 text-left">Total Amount</th>
                      {!isCancelled && (
                        <th className="px-3 py-2.5 text-center">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-slate-800 dark:text-slate-300">
                    {items.map((item) => {
                      const hasHistory = (item.invoicedQty || 0) > 0 || (item.dispatchedQty || 0) > 0 || (item.deliveredQty || 0) > 0;
                      const isOrderToCompany = item.itemStatus === 'Order to Company' || item.orderToCompanyStatus === 'Order to Company';
                      const reqQty = item.orderedQty || item.requiredQty || 1;
                      const isItemDelivered = (item.deliveredQty || 0) >= reqQty;
                      const isItemDispatched = (item.dispatchedQty || 0) >= reqQty;
                      const isItemInvoiced = (item.invoicedQty || 0) >= reqQty;
                      const isItemInScope = scopeItemIds.has(item.orderItemId) || scopeItemIds.has(item.partNo);
                      const isFullyFulfilled = isItemInvoiced || isItemDelivered;

                      return (
                        <tr key={item.orderItemId || item.partNo} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                          {!isCancelled && !isDelivered && (
                            <td className="px-2.5 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={selectedItemIds.has(item.orderItemId)}
                                disabled={isFullyFulfilled || (partialSelectionActive && !partialEligibleIds.has(item.orderItemId))}
                                title={isItemDelivered ? 'Item already delivered' : isItemInvoiced ? 'Item already invoiced' : isItemInScope ? 'Item in active Accounts Partial Scope' : ''}
                                onChange={() => handleToggleSelectItem(item.orderItemId)}
                                className="rounded border-slate-300 text-violet-600 focus:ring-violet-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed dark:border-slate-700 dark:bg-slate-900"
                              />
                            </td>
                          )}
                          <td className="px-3 py-2.5 font-mono font-medium text-slate-900 dark:text-slate-100">{item.partNo}</td>
                          <td className="px-3 py-2.5 max-w-[150px] truncate" title={item.description || ''}>{item.description || '—'}</td>
                          <td className="px-3 py-2.5 text-left font-semibold">{item.requiredQty || item.orderedQty}</td>
                          <td className="px-3 py-2.5 text-left font-medium text-emerald-700 dark:text-emerald-400">{item.availableQty || 0}</td>
                          <td className="px-3 py-2.5 text-left font-medium text-rose-700 dark:text-rose-400">{item.shortQty || 0}</td>
                          <td className="px-3 py-2.5 text-left font-medium text-blue-700 dark:text-blue-400">{item.invoicedQty || 0}</td>
                          <td className="px-3 py-2.5 text-left font-medium text-indigo-700 dark:text-indigo-400">{item.dispatchedQty || 0}</td>
                          <td className="px-3 py-2.5 text-left font-medium text-teal-700 dark:text-teal-400">{item.deliveredQty || 0}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex flex-col gap-1">
                              {isItemDelivered ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 ring-1 ring-inset ring-teal-200 dark:bg-teal-950 dark:text-teal-300">
                                  <CheckCircle2 size={10} /> Delivered ({item.deliveredQty}/{reqQty})
                                </span>
                              ) : isItemDispatched ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-950 dark:text-indigo-300">
                                  <CheckCircle2 size={10} /> Dispatched ({item.dispatchedQty}/{reqQty})
                                </span>
                              ) : isItemInvoiced ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 ring-1 ring-inset ring-blue-200 dark:bg-blue-950 dark:text-blue-300">
                                  <CheckCircle2 size={10} /> Invoiced ({item.invoicedQty}/{reqQty})
                                </span>
                              ) : isItemInScope && orderScope?.status === 'Pending Verification' ? (
                                <div className="flex flex-col gap-0.5">
                                  <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-800 ring-1 ring-inset ring-violet-200 border border-violet-300 dark:bg-violet-950 dark:text-violet-300" title="Submitted to Accounts for Partial Delivery">
                                    <Send size={10} /> Partial Deliver Submitted
                                  </span>
                                  <span className="text-[9px] text-violet-600 font-medium pl-1">In Accounts Verification</span>
                                </div>
                              ) : isItemInScope && orderScope?.status === 'Approved' ? (
                                <div className="flex flex-col gap-0.5">
                                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800 ring-1 ring-inset ring-blue-200 border border-blue-300 dark:bg-blue-950 dark:text-blue-300" title="Accounts Approved for Partial Delivery">
                                    <CheckCircle2 size={10} /> Scope Approved (Accounts)
                                  </span>
                                  <span className="text-[9px] text-blue-600 font-medium pl-1">Ready for Invoice</span>
                                </div>
                              ) : isItemInScope && orderScope?.status === 'On Hold' ? (
                                <div className="flex flex-col gap-0.5">
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 border border-amber-300 dark:bg-amber-950 dark:text-amber-300">
                                    <AlertCircle size={10} /> Scope On Hold
                                  </span>
                                </div>
                              ) : isOrderToCompany ? (
                                <span
                                  title={item.orderToCompanyDate ? `Submitted: ${item.orderToCompanyDate}` : 'Submitted to Company'}
                                  className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 border border-amber-300 dark:bg-amber-950 dark:text-amber-300"
                                >
                                  <Building2 size={10} /> Order to Company
                                </span>
                              ) : (item.shortQty || 0) > 0 ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200 dark:bg-rose-950 dark:text-rose-300">
                                  <AlertCircle size={10} /> Material Required
                                </span>
                              ) : (item.reservedQty || item.availableQty || 0) <= 0 && (item.invoicedQty || 0) <= 0 && (item.dispatchedQty || 0) <= 0 && reqQty > 0 ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200 dark:bg-amber-950 dark:text-amber-300">
                                  <Clock size={10} /> Stock Check Pending
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300">
                                  <CheckCircle2 size={10} /> Material Available
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-left font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(item.totalAmount)}</td>
                          {!isCancelled && (
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleOpenDeleteItemModal(item)}
                                disabled={actionLoading || hasHistory}
                                title={
                                  hasHistory
                                    ? `Cannot delete: ${[
                                        item.invoicedQty > 0 ? `${item.invoicedQty} invoiced` : '',
                                        item.dispatchedQty > 0 ? `${item.dispatchedQty} dispatched` : '',
                                        item.deliveredQty > 0 ? `${item.deliveredQty} delivered` : ''
                                      ].filter(Boolean).join(', ')}`
                                    : "Remove Item"
                                }
                                className={cn(
                                  "p-1.5 rounded transition-colors",
                                  hasHistory
                                    ? "text-slate-300 dark:text-slate-700 cursor-not-allowed"
                                    : "text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                                )}
                              >
                                <Trash2 size={15} />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {showPartialSubmit && selectedItemIds.size > 0 && (
              <div id="partial-submit"><FulfillmentPanel key={Array.from(selectedItemIds).sort().join('|')} orderId={orderId} module="partialDeliver" selectedItemIds={Array.from(selectedItemIds)} onSubmitted={() => router.push('/accounts')} /></div>
            )}

            {/* Dedicated Submitted Order to Company & Procurement History Section */}
            {(() => {
              const submittedItems = items.filter(
                (i) => i.itemStatus === 'Order to Company' || i.orderToCompanyStatus === 'Order to Company' || i.itemStatus === 'Arranged' || i.itemStatus === 'Partially Arranged'
              );
              const isOtcStage = currentStatus === LIFECYCLE.ORDER_TO_COMPANY;
              if (!isOtcStage && submittedItems.length === 0 && !(materialRequest && materialRequest.arrangingFrom)) return null;

              return (
                <div className="rounded-xl border border-amber-200 bg-white p-5 shadow-sm space-y-4 dark:border-amber-900/50 dark:bg-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-100 dark:border-amber-900/50 pb-3">
                    <div className="flex items-center gap-2">
                      <Building2 size={18} className="text-amber-600 dark:text-amber-400" />
                      <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Order to Company & Procurement Details {materialRequest ? `(${materialRequest.mrId})` : ''}
                      </h2>
                    </div>
                    <div className="flex items-center gap-2">
                      {isOtcStage && (
                        <span className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                          Order to Company
                        </span>
                      )}
                      {materialRequest && (
                        <a
                          href={`/orders/material-requests/${encodeURIComponent(materialRequest.mrId)}`}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1 text-xs font-semibold text-white shadow-sm hover:bg-amber-700 transition-colors"
                        >
                          <ClipboardList size={14} /> Open MR Form
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Order Overview Metadata */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs bg-amber-50/50 dark:bg-slate-800/50 p-3 rounded-lg border border-amber-100 dark:border-amber-900/40">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Original Order ID</span>
                      <span className="font-bold text-amber-900 dark:text-amber-300 font-mono">{order?.orderId}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Customer Name</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{order?.customerName || '—'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Order Date</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{formatDisplayDate(order?.orderDate) || '—'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Company / Division</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{order?.division || '—'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Sales Person</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">{order?.salesPerson || '—'}</span>
                    </div>
                  </div>

                  {/* Procurement & Vendor Arrangement Details */}
                  {materialRequest && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 dark:bg-slate-800/40 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Material Request ID</span>
                        <span className="font-bold text-purple-700 dark:text-purple-300 font-mono">{materialRequest.mrId}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Vendor / Company Name</span>
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{materialRequest.arrangingFrom || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Arrangement Order / PO No</span>
                        <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{materialRequest.arrangementOrderNumber || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Arrangement Order Date</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200">{formatDisplayDate(materialRequest.arrangementOrderDate) || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Transporter / Delivery Under</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200">{materialRequest.deliveryUnder || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Tracking ID / Waybill</span>
                        <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{materialRequest.trackingId || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">ETA (Estimated Arrival)</span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">{formatDisplayDate(materialRequest.estimatedTimeArrival) || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Approval & Admin Status</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200">{materialRequest.adminStatus || materialRequest.status || 'Pending'}</span>
                      </div>
                      {materialRequest.adminRemark && (
                        <div className="sm:col-span-4 border-t border-slate-200 dark:border-slate-800 pt-2 mt-1">
                          <span className="text-slate-500 dark:text-slate-400 block">Procurement Remarks</span>
                          <p className="text-slate-700 dark:text-slate-300 italic">{materialRequest.adminRemark}</p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Selected Submitted Material Details Table */}
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-2">Part No</th>
                          <th className="px-3 py-2">Description</th>
                          <th className="px-3 py-2 text-left">Requested Qty</th>
                          <th className="px-3 py-2 text-left">Arranged Qty</th>
                          <th className="px-3 py-2 text-left">Status</th>
                          <th className="px-3 py-2 text-left">Submission Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(submittedItems.length > 0 ? submittedItems : items).map((sItem) => (
                          <tr key={sItem.orderItemId || sItem.partNo}>
                            <td className="px-3 py-2 font-mono font-medium text-slate-900 dark:text-slate-100">{sItem.partNo}</td>
                            <td className="px-3 py-2">{sItem.description || '—'}</td>
                            <td className="px-3 py-2 font-semibold text-slate-800 dark:text-slate-200">{sItem.requiredQty || sItem.orderedQty}</td>
                            <td className="px-3 py-2 font-semibold text-emerald-700 dark:text-emerald-400">{sItem.arrangedQty || sItem.reservedQty || 0}</td>
                            <td className="px-3 py-2">
                              <span className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-950 dark:text-amber-300">
                                Order to Company
                              </span>
                            </td>
                            <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-300">{sItem.orderToCompanyDate || materialRequest?.requestDate || 'Recorded'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}

            {/* Dynamic Workflow Actions Section */}
            <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-5 shadow-sm space-y-3 dark:border-blue-900/50 dark:bg-blue-950/30">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-100 pb-3 dark:border-blue-900/50">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold text-blue-900 dark:text-blue-200">Available Workflow Actions</p>
                    <span className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', statusBadgeClass(currentStatus))}>
                      Current Stage: {currentStatus}
                    </span>
                  </div>
                  <p className="text-xs text-blue-700 dark:text-blue-300 mt-0.5">
                    Advance the order to its next eligible lifecycle stage directly from this page.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                {/* Pre-Invoice Actions */}
                {PRE_INVOICE_STAGE(currentStatus) && (
                  <div className="flex flex-wrap items-center gap-2.5">
                    {currentStatus === LIFECYCLE.MATERIAL_REQUIRED ? (
                      <>
                        <button
                          type="button"
                          onClick={handleCreateMRAndPurchaseOrder}
                          disabled={actionLoading}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 text-white px-4 py-2 text-xs font-semibold shadow-sm hover:bg-amber-600 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          {actionLoading ? <RefreshCw size={14} className="animate-spin" /> : <Building2 size={14} />}
                          {actionLoading ? 'Creating MR...' : 'Create MR & Purchase Order'}
                        </button>
                      </>
                    ) : (
                      <>
                        {hasMaterialShortage && (
                          !materialRequest ? (
                            <button
                              type="button"
                              onClick={handleCreateMR}
                              disabled={actionLoading}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 text-white px-4 py-2 text-xs font-semibold shadow-sm hover:bg-amber-600 disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              <Building2 size={14} /> Order to Company
                            </button>
                          ) : (
                            <a
                              href={`/orders/material-requests/${encodeURIComponent(materialRequest.mrId)}`}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 text-white px-4 py-2 text-xs font-semibold shadow-sm hover:bg-amber-600 transition-colors cursor-pointer"
                            >
                              <Building2 size={14} /> Order to Company ({materialRequest.mrId})
                            </a>
                          )
                        )}
                        {!hasMaterialShortage && !invoice && summary?.totalRequired>0 && summary.totalReserved<summary.totalRequired && (
                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              type="button"
                              onClick={handleRecheckOrderStock}
                              disabled={actionLoading}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 text-white px-4 py-2 text-xs font-semibold shadow-sm hover:bg-amber-600 disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              <RefreshCw size={14} className={actionLoading ? 'animate-spin' : ''} />
                              {actionLoading ? 'Checking Stock...' : 'Check Stock Now'}
                            </button>
                            <span className="text-xs text-amber-700 dark:text-amber-300">
                              Stock reservation pending (Req: {summary.totalRequired}, Reserved: {summary.totalReserved || 0}). Check stock to enable Send to Accounts or Material Request.
                            </span>
                          </div>
                        )}
                        {!hasMaterialShortage && !invoice && summary?.totalRequired>0 && summary.totalReserved>=summary.totalRequired && (
                          <button
                            type="button"
                            onClick={() => sendToAccounts(orderId)}
                            disabled={actionLoading || (summary?.hasShortage && (summary?.invoiceableQty || 0) <= 0)}
                            title={summary?.hasShortage && (summary?.invoiceableQty || 0) <= 0 ? 'Stock shortage exists. Resolve shortage or create Material Request first.' : 'Send to Accounts'}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 text-white px-4 py-2 text-xs font-semibold shadow-sm hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            <FileText size={14} /> Send to Accounts
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Order to Company Stage */}
                {currentStatus === LIFECYCLE.ORDER_TO_COMPANY && (
                  <div className="w-full flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-amber-200 dark:bg-slate-900 dark:border-amber-900/60">
                    <div className="text-xs space-y-0.5">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        Status: <span className="font-bold text-amber-800 dark:text-amber-300">Order to Company</span>
                        {materialRequest?.mrId ? (
                          <span className="ml-2 font-mono text-purple-700 dark:text-purple-300">({materialRequest.mrId})</span>
                        ) : null}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">
                        Material procurement initiated through the company-order workflow. Invoice generation remains disabled until required materials are available.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {materialRequest?.mrId && (
                        <a
                          href={`/orders/material-requests/${encodeURIComponent(materialRequest.mrId)}`}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 text-white px-4 py-2 text-xs font-semibold shadow-sm hover:bg-amber-600 transition-colors cursor-pointer"
                        >
                          <ClipboardList size={14} /> View MR ({materialRequest.mrId})
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {order?.accounts && <div className="text-xs font-semibold">Accounts · {order.accounts.status} · {order.accounts.type} {invoice && <a className="text-blue-600 underline" href={'/invoices/'+invoice.invoiceId}>Open invoice</a>}</div>}
                {!order?.accounts && currentStatus === LIFECYCLE.INVOICE && (
                  <div className="w-full flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-blue-200 dark:bg-slate-900 dark:border-slate-800">
                    <div className="text-xs space-y-0.5">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        Invoice Generated: <span className="font-mono font-bold text-blue-700 dark:text-blue-400">{invoice?.invoiceNumber || invoice?.invoiceId || '—'}</span>
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">Status: <span className="font-medium text-slate-700 dark:text-slate-300">{invoice?.invoiceStatus || 'Draft'}</span> · Amount: <span className="font-bold text-slate-900 dark:text-slate-100">{formatCurrency(invoice?.totalInvoiceAmount)}</span></p>
                    </div>
                    {isInvoiceEligibleForPayment(invoice, currentStatus) ? (
                      canSendToPayment ? (
                        <button
                          type="button"
                          onClick={openSendToPaymentModal}
                          disabled={actionLoading}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 text-white px-4 py-2 text-xs font-semibold shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                        >
                          <CreditCard size={14} /> Send to Payment
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400 italic">Send to Payment available for Billing/Admin</span>
                      )
                    ) : (
                      <span className="text-xs text-slate-400 italic">
                        {invoice ? `Invoice (${invoice.invoiceStatus || 'Draft'}) — send to Payment from the Invoice page` : 'Invoice record not available'}
                      </span>
                    )}
                  </div>
                )}

                {/* Stage 2: Payment -> Dispatch */}
                {currentStatus === LIFECYCLE.PAYMENT && (
                  <div className="w-full flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-cyan-200 dark:bg-slate-900 dark:border-slate-800">
                    <div className="text-xs space-y-0.5">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        Payment Record: <span className="font-mono font-bold text-cyan-700 dark:text-cyan-400">{payment?.paymentId || 'Pending Record'}</span>
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">Status: <span className="font-medium text-amber-700 dark:text-amber-400">{payment?.paymentStatus || 'Pending'}</span> · Invoice Amount: <span className="font-bold text-slate-900 dark:text-slate-100">{formatCurrency(payment?.invoiceAmount || invoice?.totalInvoiceAmount)}</span></p>
                    </div>
                    {canVerifyPayment && payment ? (
                      <button
                        type="button"
                        onClick={openVerifyPaymentModal}
                        disabled={actionLoading || payment?.paymentStatus?.toLowerCase() === 'verified'}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 text-white px-4 py-2 text-xs font-semibold shadow-sm hover:bg-cyan-700 disabled:opacity-50 transition-colors"
                      >
                        <CheckCircle2 size={14} /> Verify Payment & Move to Dispatch
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400 italic">Verify Payment available for Accounts/Admin</span>
                    )}
                  </div>
                )}

                {/* Stage 3: Dispatch -> Delivery */}
                {currentStatus === LIFECYCLE.DISPATCH && (
                  <div className="w-full flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-indigo-200 dark:bg-slate-900 dark:border-slate-800">
                    <div className="text-xs space-y-0.5">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        Dispatch Record: <span className="font-mono font-bold text-indigo-700 dark:text-indigo-400">{dispatch?.dispatchNumber || dispatch?.dispatchId || 'Pending Record'}</span>
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">Status: <span className="font-medium text-amber-700 dark:text-amber-400">{dispatch?.dispatchStatus || 'Pending'}</span> · Transporter: <span className="font-medium text-slate-800 dark:text-slate-200">{dispatch?.transporter || 'Not Assigned'}</span></p>
                    </div>
                    {canCompleteDispatch && dispatch ? (
                      <button
                        type="button"
                        onClick={openCompleteDispatchModal}
                        disabled={actionLoading || dispatch?.dispatchStatus?.toLowerCase() === 'completed'}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 text-white px-4 py-2 text-xs font-semibold shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                      >
                        <Truck size={14} /> Complete Dispatch & Move to Delivery
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400 italic">Complete Dispatch available for Logistics/Admin</span>
                    )}
                  </div>
                )}

                {/* Stage 4: Delivery -> Delivered */}
                {currentStatus === LIFECYCLE.DELIVERY && (
                  <div className="w-full flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-teal-200 dark:bg-slate-900 dark:border-slate-800">
                    <div className="text-xs space-y-0.5">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        Delivery Record: <span className="font-mono font-bold text-teal-700 dark:text-teal-400">{delivery?.deliveryId || 'Pending Record'}</span>
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">Status: <span className="font-medium text-amber-700 dark:text-amber-400">{delivery?.deliveryStatus || 'Pending'}</span> · Received By: <span className="font-medium text-slate-800 dark:text-slate-200">{delivery?.receivedBy || 'Pending Receipt'}</span></p>
                    </div>
                    {canCompleteDelivery && delivery ? (
                      <button
                        type="button"
                        onClick={openCompleteDeliveryModal}
                        disabled={actionLoading || delivery?.deliveryStatus?.toLowerCase() === 'completed'}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 text-white px-4 py-2 text-xs font-semibold shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                      >
                        <PackageCheck size={14} /> Complete Delivery & Mark Delivered
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400 italic">Complete Delivery available for Logistics/Admin</span>
                    )}
                  </div>
                )}

                {/* Terminal States */}
                {isDelivered && (
                  <div className="w-full p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium flex items-center gap-2 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400" />
                    <span>Order lifecycle is complete. This order is marked as {currentStatus}.</span>
                  </div>
                )}

                {isCancelled && (
                  <div className="w-full p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium flex items-center gap-2 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-300">
                    <XCircle size={16} className="text-rose-600 dark:text-rose-400" />
                    <span>This order has been cancelled. No further workflow actions can be taken.</span>
                  </div>
                )}
              </div>
            </div>



            {/* Dedicated Invoice Details Section (Supports Multiple Partial Invoices) */}
            {invoicesList.length > 0 && (
              <div className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-100 dark:border-slate-800 pb-3">
                  <div className="flex items-center gap-2">
                    <FileText size={18} className="text-blue-600 dark:text-blue-400" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Invoice Records & Billing Details ({invoicesList.length})
                    </h2>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">
                      Total Invoiced: <b className="text-blue-700 dark:text-blue-400 font-bold">{formatCurrency(totalInvoicedAmount)}</b>
                    </span>
                  </div>
                </div>

                <div className="space-y-3">
                  {invoicesList.map((inv, idx) => (
                    <div key={inv.invoiceId || idx} className="rounded-lg border border-blue-100 bg-blue-50/50 p-3 dark:border-slate-800 dark:bg-slate-800/50 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                            Batch #{idx + 1}
                          </span>
                          <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset', inv.invoiceStatus === 'Sent' ? 'bg-indigo-50 text-indigo-700 ring-indigo-200' : 'bg-blue-50 text-blue-700 ring-blue-200')}>
                            {inv.invoiceStatus || 'Generated'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <a
                            href={`/invoices/${inv.invoiceId}`}
                            className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400"
                          >
                            Open Invoice →
                          </a>
                          {inv.invoiceId === invoice?.invoiceId && (
                            <button
                              type="button"
                              onClick={handleDownloadPdf}
                              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
                            >
                              <FileDown size={13} /> PDF
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Invoice Number</span>
                          <span className="font-bold text-blue-900 dark:text-blue-300 font-mono">{inv.invoiceNumber || inv.invoiceId}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Invoice Date</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">{formatDisplayDate(inv.invoiceDate) || '—'}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Total Invoice Amount</span>
                          <span className="font-bold text-blue-700 dark:text-blue-400">{formatCurrency(inv.totalInvoiceAmount)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Created By</span>
                          <span className="font-medium text-slate-800 dark:text-slate-200">{inv.createdBy || 'System'}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Dedicated Payment Details Section (Multiple Payments Support) */}
            {paymentsList && paymentsList.length > 0 && (
              <div className="rounded-xl border border-cyan-200 bg-white p-5 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-100 dark:border-slate-800 pb-3">
                  <div className="flex items-center gap-2">
                    <CreditCard size={18} className="text-cyan-600 dark:text-cyan-400" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Payment Records & Verification ({paymentsList.length})
                    </h2>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">
                      Verified Paid: <b className="text-emerald-700 dark:text-emerald-400 font-bold">{formatCurrency(totalPaidAmount)}</b>
                    </span>
                    {totalInvoicedAmount > totalPaidAmount && (
                      <span className="text-amber-700 dark:text-amber-400">
                        Pending: <b className="text-amber-700 dark:text-amber-400 font-bold">{formatCurrency(totalInvoicedAmount - totalPaidAmount)}</b>
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-3">
                  {paymentsList.map((p, idx) => (
                    <div key={p.paymentId || idx} className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-cyan-50/50 dark:bg-slate-800/50 p-3 rounded-lg border border-cyan-100 dark:border-slate-800">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Payment ID</span>
                        <span className="font-bold text-cyan-900 dark:text-cyan-300 font-mono">{p.paymentId}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Payment Date</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">{formatDisplayDate(p.paymentDate) || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Payment Amount</span>
                        <span className="font-bold text-emerald-700 dark:text-emerald-400">{formatCurrency(p.paymentAmount)}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Payment Status</span>
                        <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset', p.paymentStatus === 'Verified' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400' : 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400')}>
                          {p.paymentStatus || 'Pending'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Payment Mode</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">{p.paymentMode || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Txn Reference</span>
                        <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{p.transactionReference || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Bank Name</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200">{p.bank || '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Verified By</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200">{p.verifiedBy || '—'}</span>
                      </div>
                      {(() => {
                        const cleanRemark = formatRemarkText(p.remark);
                        if (!cleanRemark) return null;
                        return (
                          <div className="sm:col-span-4 border-t border-cyan-100 dark:border-slate-800 pt-2 mt-1">
                            <span className="text-slate-500 dark:text-slate-400 block">Remark</span>
                            <p className="text-slate-700 dark:text-slate-300">{cleanRemark}</p>
                          </div>
                        );
                      })()}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Eye-Catching Dispatch Records Section */}
            {dispatchesList.length > 0 && (
              <div className="rounded-2xl border border-indigo-200/80 bg-white shadow-sm overflow-hidden dark:border-indigo-900/60 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-indigo-600 via-indigo-500 to-blue-600 px-5 py-3.5 text-white">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/20 backdrop-blur-xs">
                      <Truck size={18} className="text-white" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold tracking-tight">Dispatch Details ({dispatchesList.length})</h2>
                      <p className="text-[11px] text-indigo-100">Shipment batches, transporter & LR tracking</p>
                    </div>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-white/20 px-3 py-1 text-[11px] font-bold text-white ring-1 ring-inset ring-white/30">
                    Total Dispatched Qty: {dispatchesList.reduce((s, d) => s + (Number(d.dispatchQty) || 0), 0)}
                  </span>
                </div>
                <div className="p-4 space-y-3">
                  {dispatchesList.map((d, idx) => {
                    const isDone = (d.dispatchStatus || '').toLowerCase() === 'completed';
                    const cleanNote = formatRemarkText(d.remark);
                    return (
                      <div key={d.dispatchId || idx} className="rounded-xl border border-indigo-100 bg-gradient-to-br from-indigo-50/60 via-white to-blue-50/40 p-4 space-y-3 transition-shadow hover:shadow-sm dark:border-slate-800 dark:from-slate-800/80 dark:to-slate-900">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100/80 pb-2.5 dark:border-slate-800">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="inline-flex items-center rounded-md bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white">
                              Batch #{idx + 1}
                            </span>
                            <span className="font-mono text-xs font-bold text-indigo-950 dark:text-indigo-200">
                              {d.dispatchNumber || d.dispatchId}
                            </span>
                            <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 ring-inset', isDone ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300')}>
                              {d.dispatchStatus || 'Pending'}
                            </span>
                          </div>
                          <a
                            href={`/dispatch/${d.dispatchId}`}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 transition-colors"
                          >
                            Open Dispatch →
                          </a>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Dispatch Date</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-100">{formatDisplayDate(d.dispatchDate) || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Dispatch Qty</span>
                            <span className="font-bold text-indigo-700 dark:text-indigo-300">{d.dispatchQty}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Transporter</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-100">{d.transporter || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Transport Pay By</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-100">{d.transportPayBy || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Transport Amount</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              {d.transportAmount != null ? formatCurrency(d.transportAmount) : '—'}
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">LR Number</span>
                            <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">{d.lrNumber || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Vehicle Number</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-100">{d.vehicleNumber || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Prepared By</span>
                            <span className="font-medium text-slate-700 dark:text-slate-200">{d.preparedBy || '—'}</span>
                          </div>
                          <div className="sm:col-span-2">
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Dispatch Address</span>
                            <span className="font-medium text-slate-700 dark:text-slate-200">{d.dispatchAddress || '—'}</span>
                          </div>
                        </div>
                        {cleanNote && (
                          <div className="border-t border-indigo-100/80 pt-2 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">Remark:</span> {cleanNote}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Eye-Catching Delivery & POD Records Section */}
            {deliveriesList.length > 0 && (
              <div className="rounded-2xl border border-teal-200/80 bg-white shadow-sm overflow-hidden dark:border-teal-900/60 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-teal-600 via-emerald-600 to-cyan-600 px-5 py-3.5 text-white">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/20 backdrop-blur-xs">
                      <PackageCheck size={18} className="text-white" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold tracking-tight">Delivery & POD Details ({deliveriesList.length})</h2>
                      <p className="text-[11px] text-teal-100">Customer receipt confirmation & proof of delivery</p>
                    </div>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-white/20 px-3 py-1 text-[11px] font-bold text-white ring-1 ring-inset ring-white/30">
                    {deliveriesList.filter((d) => ['verified', 'completed'].includes((d.deliveryStatus || '').toLowerCase())).length} / {deliveriesList.length} Verified
                  </span>
                </div>
                <div className="p-4 space-y-3">
                  {deliveriesList.map((d, idx) => {
                    const isVerified = ['verified', 'completed'].includes((d.deliveryStatus || '').toLowerCase());
                    const cleanNote = formatRemarkText(d.deliveryRemark);
                    return (
                      <div key={d.deliveryId || idx} className="rounded-xl border border-teal-100 bg-gradient-to-br from-teal-50/60 via-white to-emerald-50/40 p-4 space-y-3 transition-shadow hover:shadow-sm dark:border-slate-800 dark:from-slate-800/80 dark:to-slate-900">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-teal-100/80 pb-2.5 dark:border-slate-800">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="inline-flex items-center rounded-md bg-teal-600 px-2 py-0.5 text-[10px] font-bold text-white">
                              Batch #{idx + 1}
                            </span>
                            <span className="font-mono text-xs font-bold text-teal-950 dark:text-teal-200">
                              {d.deliveryId}
                            </span>
                            <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 ring-inset', isVerified ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300')}>
                              {d.deliveryStatus || 'Pending'}
                            </span>
                          </div>
                          <a
                            href={`/delivery/${d.deliveryId}`}
                            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-teal-700 transition-colors"
                          >
                            Open Delivery →
                          </a>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Delivery Date</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-100">{formatDisplayDate(d.deliveryDate) || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Received By</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-100">{d.receivedBy || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">POD Number</span>
                            <span className="font-mono font-bold text-teal-700 dark:text-teal-300">{d.podNumber || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Contact</span>
                            <span className="font-medium text-slate-700 dark:text-slate-200">{d.receiverContact || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Verified By</span>
                            <span className="font-medium text-slate-700 dark:text-slate-200">{d.verifiedBy || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">Verification Date</span>
                            <span className="font-medium text-slate-700 dark:text-slate-200">{formatDisplayDate(d.verificationDate) || '—'}</span>
                          </div>
                          {d.podFile && (
                            <div className="sm:col-span-2">
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 block">POD File / Reference</span>
                              <span className="font-medium text-teal-700 dark:text-teal-300 break-all">{d.podFile}</span>
                            </div>
                          )}
                        </div>
                        {cleanNote && (
                          <div className="border-t border-teal-100/80 pt-2 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">Remark:</span> {cleanNote}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}


          </div>

          {/* Right Side Column (1 col): Related Documents + Timeline */}
          <div className="space-y-6">
            {/* Related Documents Cards */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">Related Module Documents</h2>

              <div className="space-y-2.5 text-xs">
                {/* Material Request */}
                <div className="p-3 rounded-lg border border-slate-100 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"><ClipboardList size={14} className="text-purple-600 dark:text-purple-400" /> Material Request</span>
                    <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full', materialRequest ? 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400')}>
                      {materialRequest ? materialRequest.status : 'None'}
                    </span>
                  </div>
                  {materialRequest ? (
                    <p className="text-slate-600 dark:text-slate-400 font-mono text-[11px]">MR ID: {materialRequest.mrId} · Shortage: {materialRequest.shortQty}</p>
                  ) : (
                    <p className="text-slate-400 italic">No Material Request created</p>
                  )}
                </div>

                {/* Invoices */}
                <div className="p-3 rounded-lg border border-slate-100 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"><FileText size={14} className="text-blue-600 dark:text-blue-400" /> Invoices ({invoicesList.length})</span>
                    <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full', invoicesList.length > 0 ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400')}>
                      {invoicesList.length > 0 ? (invoice?.invoiceStatus || 'Generated') : 'None'}
                    </span>
                  </div>
                  {invoicesList.length > 0 ? (
                    <div className="space-y-1.5 pt-0.5">
                      {invoicesList.map((inv, idx) => (
                        <a
                          key={inv.invoiceId || idx}
                          href={`/invoices/${inv.invoiceId}`}
                          className="block rounded border border-blue-100 bg-white px-2 py-1.5 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900"
                        >
                          <div className="flex items-center justify-between text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                            <span className="font-mono">{inv.invoiceNumber || inv.invoiceId}</span>
                            <span>{formatCurrency(inv.totalInvoiceAmount)}</span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Batch #{idx + 1} · {formatDisplayDate(inv.invoiceDate) || '—'} · {inv.invoiceStatus || 'Generated'}
                          </div>
                        </a>
                      ))}
                      {invoice && (
                        <button
                          type="button"
                          onClick={handleDownloadPdf}
                          className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
                        >
                          <FileDown size={14} /> Download Latest PDF
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-slate-400 italic">No Invoice generated</p>
                  )}
                </div>

                {/* Payments */}
                <div className="p-3 rounded-lg border border-slate-100 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"><CreditCard size={14} className="text-cyan-600 dark:text-cyan-400" /> Payments ({paymentsList.length})</span>
                    <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full', paymentsList.length > 0 ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400')}>
                      {paymentsList.length > 0 ? (paymentsList.every(p => p.paymentStatus === 'Verified') ? 'Verified' : 'Pending') : 'None'}
                    </span>
                  </div>
                  {paymentsList.length > 0 ? (
                    <div className="space-y-1">
                      {paymentsList.map((p) => (
                        <p key={p.paymentId} className="text-slate-600 dark:text-slate-400 font-mono text-[11px]">
                          {p.paymentId}: {formatCurrency(p.paymentAmount)} ({p.paymentStatus || 'Pending'})
                        </p>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-400 italic">No Payment recorded</p>
                  )}
                </div>

                {/* Dispatches */}
                <div className="p-3 rounded-lg border border-slate-100 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"><Truck size={14} className="text-indigo-600 dark:text-indigo-400" /> Dispatches ({dispatchesList.length})</span>
                    <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full', dispatchesList.length > 0 ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400')}>
                      {dispatchesList.length > 0 ? (dispatchesList.every(d => (d.dispatchStatus || '').toLowerCase() === 'completed') ? 'Completed' : 'Pending') : 'None'}
                    </span>
                  </div>
                  {dispatchesList.length > 0 ? (
                    <div className="space-y-1.5">
                      {dispatchesList.map((d, idx) => (
                        <a
                          key={d.dispatchId || idx}
                          href={`/dispatch/${d.dispatchId}`}
                          className="block rounded border border-indigo-100 bg-white px-2 py-1.5 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-900"
                        >
                          <div className="flex items-center justify-between text-[11px] font-semibold text-indigo-800 dark:text-indigo-300">
                            <span className="font-mono truncate max-w-[160px]">{d.dispatchNumber || d.dispatchId}</span>
                            <span>Qty: {d.dispatchQty}</span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Batch #{idx + 1} · {formatDisplayDate(d.dispatchDate) || '—'}{d.transporter ? ` · ${d.transporter}` : ''}{d.lrNumber ? ` · LR: ${d.lrNumber}` : ''}{d.vehicleNumber ? ` · ${d.vehicleNumber}` : ''}
                          </div>
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-400 italic">No Dispatch record</p>
                  )}
                </div>

                {/* Deliveries */}
                <div className="p-3 rounded-lg border border-slate-100 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"><PackageCheck size={14} className="text-teal-600 dark:text-teal-400" /> Deliveries ({deliveriesList.length})</span>
                    <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded-full', deliveriesList.length > 0 ? 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400')}>
                      {deliveriesList.length > 0 ? (deliveriesList.every(d => ['verified', 'completed'].includes((d.deliveryStatus || '').toLowerCase())) ? 'Verified' : 'Pending') : 'None'}
                    </span>
                  </div>
                  {deliveriesList.length > 0 ? (
                    <div className="space-y-1.5">
                      {deliveriesList.map((d, idx) => (
                        <a
                          key={d.deliveryId || idx}
                          href={`/delivery/${d.deliveryId}`}
                          className="block rounded border border-teal-100 bg-white px-2 py-1.5 hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-900"
                        >
                          <div className="flex items-center justify-between text-[11px] font-semibold text-teal-800 dark:text-teal-300">
                            <span className="font-mono truncate max-w-[160px]">{d.deliveryId}</span>
                            <span>{d.deliveryStatus || 'Pending'}</span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Batch #{idx + 1} · {formatDisplayDate(d.deliveryDate) || '—'} · Recv: {d.receivedBy || '—'}{d.podNumber ? ` · POD: ${d.podNumber}` : ''}
                          </div>
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-400 italic">No Delivery record</p>
                  )}
                </div>
              </div>
            </div>

            {/* Complete Order Timeline */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">Order History Timeline</h2>
              <TrackerTimeline timeline={timeline} layout="vertical" />
            </div>
          </div>
        </div>
      ) : null}

      {/* MODAL 1: Send to Payment */}
      {showSendToPaymentModal && invoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Send Invoice to Payment</h3>
              <button type="button" onClick={() => setShowSendToPaymentModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
            </div>
            <form onSubmit={handleSendToPaymentSubmit} className="space-y-4 text-xs">
              <div className="bg-blue-50/70 p-3 rounded-lg border border-blue-100 dark:bg-slate-800 dark:border-slate-700 space-y-1">
                <p className="font-semibold text-blue-900 dark:text-blue-300">Invoice: {invoice.invoiceNumber || invoice.invoiceId}</p>
                <p className="text-slate-600 dark:text-slate-400">Total Invoice Amount: <b className="text-slate-900 dark:text-slate-100">{formatCurrency(invoice.totalInvoiceAmount)}</b></p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Amount Received Now (₹)
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  max={invoice.totalInvoiceAmount}
                  value={paymentForm.paymentAmount}
                  onChange={(e) => setPaymentForm((prev) => ({ ...prev, paymentAmount: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 font-semibold"
                />
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Enter amount received now (e.g. partial payment like ₹10,000). Remaining balance will be tracked in Pending Payments.
                </p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Payment Mode</label>
                <select
                  value={paymentForm.paymentMode}
                  onChange={(e) => setPaymentForm((prev) => ({ ...prev, paymentMode: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                >
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Online">Online</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transaction Reference / Cheque No</label>
                <input
                  type="text"
                  placeholder="e.g. TXN12345678"
                  value={paymentForm.transactionReference}
                  onChange={(e) => setPaymentForm((prev) => ({ ...prev, transactionReference: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Bank Name</label>
                <input
                  type="text"
                  placeholder="e.g. HDFC Bank"
                  value={paymentForm.bank}
                  onChange={(e) => setPaymentForm((prev) => ({ ...prev, bank: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Remark</label>
                <input
                  type="text"
                  placeholder="Optional remark"
                  value={paymentForm.remark}
                  onChange={(e) => setPaymentForm((prev) => ({ ...prev, remark: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowSendToPaymentModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {actionLoading ? 'Submitting...' : 'Confirm Send to Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Verify Payment */}
      {showVerifyPaymentModal && payment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Verify Payment</h3>
              <button type="button" onClick={() => setShowVerifyPaymentModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
            </div>
            <form onSubmit={handleVerifyPaymentSubmit} className="space-y-4 text-xs">
              <div className="bg-cyan-50/70 p-3 rounded-lg border border-cyan-100 dark:bg-slate-800 dark:border-slate-700 space-y-1">
                <p className="font-semibold text-cyan-900 dark:text-cyan-300">Payment ID: {payment.paymentId}</p>
                <p className="text-slate-600 dark:text-slate-400">Amount: <b className="text-slate-900 dark:text-slate-100">{formatCurrency(payment.paymentAmount || payment.invoiceAmount)}</b></p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Payment Mode</label>
                <input
                  type="text"
                  placeholder="Bank Transfer / Cheque / UPI"
                  value={verifyPaymentForm.paymentMode}
                  onChange={(e) => setVerifyPaymentForm((prev) => ({ ...prev, paymentMode: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transaction Reference</label>
                <input
                  type="text"
                  placeholder="Reference number"
                  value={verifyPaymentForm.transactionReference}
                  onChange={(e) => setVerifyPaymentForm((prev) => ({ ...prev, transactionReference: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Bank Name</label>
                <input
                  type="text"
                  placeholder="Bank Name"
                  value={verifyPaymentForm.bank}
                  onChange={(e) => setVerifyPaymentForm((prev) => ({ ...prev, bank: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Verification Remark</label>
                <input
                  type="text"
                  placeholder="Verified by Accounts team"
                  value={verifyPaymentForm.remark}
                  onChange={(e) => setVerifyPaymentForm((prev) => ({ ...prev, remark: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowVerifyPaymentModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-lg bg-cyan-600 px-4 py-1.5 font-semibold text-white hover:bg-cyan-700 disabled:opacity-50"
                >
                  {actionLoading ? 'Verifying...' : 'Verify & Move to Dispatch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Complete Dispatch */}
      {showCompleteDispatchModal && dispatch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Complete Dispatch</h3>
              <button type="button" onClick={() => setShowCompleteDispatchModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
            </div>
            <form onSubmit={handleCompleteDispatchSubmit} className="space-y-4 text-xs">
              <div className="bg-indigo-50/70 p-3 rounded-lg border border-indigo-100 dark:bg-slate-800 dark:border-slate-700 space-y-1">
                <p className="font-semibold text-indigo-900 dark:text-indigo-300">Dispatch: {dispatch.dispatchNumber || dispatch.dispatchId}</p>
                <p className="text-slate-600 dark:text-slate-400">Dispatch Qty: <b className="text-slate-900 dark:text-slate-100">{dispatch.dispatchQty}</b></p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transporter Name</label>
                <input
                  type="text"
                  placeholder="e.g. V-Trans / Blue Dart"
                  value={dispatchForm.transporter}
                  onChange={(e) => setDispatchForm((prev) => ({ ...prev, transporter: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transport Pay By</label>
                  <select
                    value={dispatchForm.transportPayBy || ''}
                    onChange={(e) => setDispatchForm((prev) => ({ ...prev, transportPayBy: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                  >
                    <option value="">Select...</option>
                    {TRANSPORT_PAY_BY_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Transport Amount (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="e.g. 500"
                    value={dispatchForm.transportAmount ?? ''}
                    onChange={(e) => setDispatchForm((prev) => ({ ...prev, transportAmount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">LR Number / Waybill</label>
                <input
                  type="text"
                  placeholder="e.g. LR-987654"
                  value={dispatchForm.lrNumber}
                  onChange={(e) => setDispatchForm((prev) => ({ ...prev, lrNumber: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Vehicle Number</label>
                <input
                  type="text"
                  placeholder="e.g. MH-04-AB-1234"
                  value={dispatchForm.vehicleNumber}
                  onChange={(e) => setDispatchForm((prev) => ({ ...prev, vehicleNumber: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Dispatch Address</label>
                <textarea
                  rows={2}
                  placeholder="Destination delivery address"
                  value={dispatchForm.dispatchAddress}
                  onChange={(e) => setDispatchForm((prev) => ({ ...prev, dispatchAddress: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Remark</label>
                <input
                  type="text"
                  placeholder="Optional remark"
                  value={dispatchForm.remark}
                  onChange={(e) => setDispatchForm((prev) => ({ ...prev, remark: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCompleteDispatchModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {actionLoading ? 'Completing...' : 'Complete & Move to Delivery'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Complete Delivery */}
      {showCompleteDeliveryModal && delivery && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Complete Delivery</h3>
              <button type="button" onClick={() => setShowCompleteDeliveryModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"><X size={18} /></button>
            </div>
            <form onSubmit={handleCompleteDeliverySubmit} className="space-y-4 text-xs">
              <div className="bg-teal-50/70 p-3 rounded-lg border border-teal-100 dark:bg-slate-800 dark:border-slate-700 space-y-1">
                <p className="font-semibold text-teal-900 dark:text-teal-300">Delivery ID: {delivery.deliveryId}</p>
                <p className="text-slate-600 dark:text-slate-400">Order ID: <b className="text-slate-900 dark:text-slate-100">{orderId}</b></p>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Received By (Customer Contact)</label>
                <input
                  type="text"
                  placeholder="Person name at receiving end"
                  value={deliveryForm.receivedBy}
                  onChange={(e) => setDeliveryForm((prev) => ({ ...prev, receivedBy: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Receiver Contact Number</label>
                <input
                  type="text"
                  placeholder="Phone number"
                  value={deliveryForm.receiverContact}
                  onChange={(e) => setDeliveryForm((prev) => ({ ...prev, receiverContact: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">POD Number</label>
                <input
                  type="text"
                  placeholder="Proof of Delivery Number"
                  value={deliveryForm.podNumber}
                  onChange={(e) => setDeliveryForm((prev) => ({ ...prev, podNumber: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">POD File URL / Reference</label>
                <input
                  type="text"
                  placeholder="URL or document reference"
                  value={deliveryForm.podFile}
                  onChange={(e) => setDeliveryForm((prev) => ({ ...prev, podFile: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Delivery Remark</label>
                <input
                  type="text"
                  placeholder="Optional remark"
                  value={deliveryForm.remark}
                  onChange={(e) => setDeliveryForm((prev) => ({ ...prev, remark: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCompleteDeliveryModal(false)}
                  className="rounded-lg border border-slate-200 px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {actionLoading ? 'Completing...' : 'Complete Delivery & Mark Delivered'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Item Modal */}
      {showAddItemModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-2xs p-4" onClick={() => setShowAddItemModal(false)}>
          <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl w-full max-w-lg overflow-hidden border border-slate-200 dark:border-slate-800" onClick={(e) => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 bg-slate-900 text-white dark:bg-slate-800">
              <h3 className="text-base font-bold flex items-center gap-2">
                <Plus className="w-5 h-5 text-blue-400" />
                Add Item to Order
              </h3>
              <button
                type="button"
                onClick={() => setShowAddItemModal(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleAddItemSubmit} className="p-6 space-y-4">
              {/* Product Search Input */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Search Product (Part Number or Description) *
                </label>
                <div className="relative">
                  <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={inventorySearch}
                    onChange={(e) => setInventorySearch(e.target.value)}
                    placeholder="Type Part No or Description to search..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-8 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100"
                  />
                  {inventorySearch && (
                    <button
                      type="button"
                      onClick={() => setInventorySearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                {/* Search Loading Indicator */}
                {searchingInventory && (
                  <p className="text-[11px] text-blue-600 dark:text-blue-400 flex items-center gap-1 mt-1">
                    <RefreshCw size={12} className="animate-spin" /> Searching inventory...
                  </p>
                )}

                {/* Search Results Dropdown List */}
                {!selectedInventoryPart && searchResults.length > 0 && (
                  <div className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg dark:bg-slate-800 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-700/60 z-10">
                    {searchResults.map((p) => {
                      const avail = p.freeStock ?? p.calc?.totalQty ?? p.totalQty ?? 0;
                      return (
                        <div
                          key={p.partNo}
                          onClick={() => {
                            setSelectedInventoryPart(p);
                            setSearchResults([]);
                          }}
                          className="p-2.5 hover:bg-blue-50 dark:hover:bg-slate-700/60 cursor-pointer transition flex items-center justify-between text-xs"
                        >
                          <div>
                            <span className="font-mono font-bold text-blue-600 dark:text-blue-400 block">{p.partNo}</span>
                            <span className="text-slate-600 dark:text-slate-300 text-[11px] truncate max-w-[260px] block">{p.description || '—'}</span>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="text-slate-500 dark:text-slate-400 text-[10px] block">Stock: <b className={avail > 0 ? "text-emerald-600 font-bold" : "text-rose-600 font-bold"}>{avail}</b></span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200 block">{formatCurrency(p.unitPrice || p.rate || 0)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Selected Product Card */}
              {selectedInventoryPart ? (
                <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3.5 space-y-2 dark:bg-slate-800/80 dark:border-blue-900/60">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-blue-600 dark:text-blue-400 tracking-wider">Selected Product</span>
                      <h4 className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">{selectedInventoryPart.partNo}</h4>
                      <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">{selectedInventoryPart.description || '—'}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedInventoryPart(null)}
                      className="text-xs text-rose-600 hover:text-rose-800 underline font-medium cursor-pointer"
                    >
                      Change
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-blue-100 dark:border-slate-700 text-xs">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block text-[10px]">Physical Stock</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">{selectedInventoryPart.freeStock ?? selectedInventoryPart.calc?.totalQty ?? selectedInventoryPart.totalQty ?? 0} {selectedInventoryPart.uom || 'NOS'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block text-[10px]">Unit Price</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">{formatCurrency(selectedInventoryPart.unitPrice || selectedInventoryPart.rate || 0)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block text-[10px]">GST Rate</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">{selectedInventoryPart.gstRate || 18}%</span>
                    </div>
                  </div>
                </div>
              ) : (
                inventorySearch.trim().length >= 2 && !searchingInventory && searchResults.length === 0 && (
                  <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">No matching products found in inventory.</p>
                )
              )}

              {/* Quantity Input & Calculation */}
              {selectedInventoryPart && (
                <div className="space-y-3 pt-1">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Required Quantity *
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={addItemQty}
                      onChange={(e) => setAddItemQty(e.target.value)}
                      required
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100"
                    />
                  </div>

                  {/* Amount Breakdown Preview */}
                  {(() => {
                    const price = selectedInventoryPart.unitPrice || selectedInventoryPart.rate || 0;
                    const gst = selectedInventoryPart.gstRate || 18;
                    const qty = Number(addItemQty) || 0;
                    const basic = qty * price;
                    const gstAmt = (basic * gst) / 100;
                    const total = basic + gstAmt;

                    return (
                      <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block text-[10px]">Calculated Line Total</span>
                          <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            Basic: {formatCurrency(basic)} + GST ({gst}%): {formatCurrency(gstAmt)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-base font-bold text-blue-700 dark:text-blue-400 font-mono block">
                            {formatCurrency(total)}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Error Alert inside Modal */}
              {addItemModalError && (
                <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 p-2.5 rounded-lg border border-rose-200 dark:bg-rose-950/40 dark:border-rose-900">
                  {addItemModalError}
                </p>
              )}

              {/* Modal Action Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddItemModal(false)}
                  disabled={addItemModalSubmitting}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addItemModalSubmitting || !selectedInventoryPart || Number(addItemQty) <= 0}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition shadow-sm cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {addItemModalSubmitting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>Add Item to Order</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Item Confirmation Modal */}
      {itemToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-2xs p-4" onClick={() => setItemToDelete(null)}>
          <div className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl w-full max-w-md overflow-hidden border border-rose-200 dark:border-rose-900/50" onClick={(e) => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 bg-rose-700 text-white">
              <h3 className="text-base font-bold flex items-center gap-2">
                <Trash2 className="w-5 h-5 text-rose-200" />
                Remove Order Item
              </h3>
              <button
                type="button"
                onClick={() => setItemToDelete(null)}
                className="p-1 text-rose-200 hover:text-white rounded-lg hover:bg-rose-800 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-6 space-y-4 text-xs">
              <p className="text-slate-700 dark:text-slate-300">
                Are you sure you want to remove this item from Order <strong className="font-mono text-slate-900 dark:text-slate-100">{orderId}</strong>?
              </p>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2 dark:bg-slate-800 dark:border-slate-700">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">Part Number</span>
                  <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">{itemToDelete.partNo}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">Description</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">{itemToDelete.description || '—'}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                  <div>
                    <span className="text-slate-500 block text-[10px]">Required Quantity</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100">{itemToDelete.requiredQty || itemToDelete.orderedQty} {itemToDelete.uom || 'NOS'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">Line Total Amount</span>
                    <span className="font-bold text-blue-700 dark:text-blue-400 font-mono">{formatCurrency(itemToDelete.totalAmount)}</span>
                  </div>
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-200 p-3 rounded-lg text-amber-800 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Removing this item will release its reserved stock and recalculate all order quantity and amount summaries.
                </span>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setItemToDelete(null)}
                  disabled={actionLoading}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteItem}
                  disabled={actionLoading}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 transition shadow-sm cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {actionLoading && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>Remove Item</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Transfer Reservation Modal */}
      <TransferReservationModal
        isOpen={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        onSuccess={loadAllData}
        initialDestId={orderId}
        initialPartNo={selectedTransferItem?.partNo || ''}
      />
    </div>
  );
}

function PRE_INVOICE_STAGE(status) {
  const s = normalizeLifecycle(status);
  return [
    LIFECYCLE.AVAILABLE,
    LIFECYCLE.PROCESSING,
    LIFECYCLE.WON,
    LIFECYCLE.MATERIAL_REQUIRED,
    LIFECYCLE.MATERIAL_AVAILABLE,
  ].includes(s);
}
