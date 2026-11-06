import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrency, formatNumber } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';

/**
 * Converts a positive number to Indian Rupees Amount in Words.
 */
export function numberToWords(num) {
  if (num === null || num === undefined || isNaN(num) || num <= 0) {
    return 'Zero Rupees Only';
  }

  const a = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'
  ];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function inWords(n) {
    if (n < 20) return a[n];
    if (n < 100) return b[Math.floor(n / 10)] + (n % 10 ? ' ' + a[n % 10] : '');
    if (n < 1000) return a[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' and ' + inWords(n % 100) : '');
    if (n < 100000) return inWords(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 ? ' ' + inWords(n % 1000) : '');
    if (n < 10000000) return inWords(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 ? ' ' + inWords(n % 100000) : '');
    return inWords(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 ? ' ' + inWords(n % 10000000) : '');
  }

  const integerPart = Math.floor(num);
  const decimalPart = Math.round((num - integerPart) * 100);

  let words = inWords(integerPart) + ' Rupees';
  if (decimalPart > 0) {
    words += ' and ' + inWords(decimalPart) + ' Paise';
  }
  return words + ' Only';
}

/**
 * Generates and downloads an A4 Invoice PDF.
 *
 * @param {Object} invoice - Invoice record (invoiceNumber, invoiceDate, totalInvoiceAmount, basicAmount, gstAmount, etc.)
 * @param {Object} order - Related Order record (orderId, orderNumber, customerName, orderDate, division, etc.)
 * @param {Array} items - Line items (partNo, description, quantity, unitPrice, gstRate, totalAmount)
 */
export function generateInvoicePdf(invoice = {}, order = {}, items = []) {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210
  const margin = 14;
  let y = 14;

  // Colors
  const primaryColor = [30, 58, 138]; // Deep Blue (#1E3A8A)
  const textColor = [30, 41, 59]; // Dark Slate (#1E293B)
  const mutedColor = [100, 116, 139]; // Slate 500 (#64748B)
  const lightBg = [248, 250, 252]; // Slate 50 (#F8FAFC)

  // Header Title Area
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(...primaryColor);
  doc.text('TAX INVOICE', margin, y + 6);

  // Invoice Number & Date Box (Right Aligned)
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...textColor);
  const invNoText = `Invoice No: ${invoice.invoiceNumber || invoice.invoiceId || '—'}`;
  const invDateText = `Date: ${formatDisplayDate(invoice.invoiceDate) || invoice.invoiceDate || '—'}`;
  doc.text(invNoText, pageWidth - margin, y + 2, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...mutedColor);
  doc.text(invDateText, pageWidth - margin, y + 7, { align: 'right' });

  y += 16;

  // Company Name Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...textColor);
  doc.text('O2D BUSINESS PROCESS MANAGEMENT', margin, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...mutedColor);
  doc.text('Order-to-Deliver Operations Division | GSTIN: 27AAAAA0000A1Z5', margin, y + 4.5);

  y += 10;

  // Horizontal Divider
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.5);
  doc.line(margin, y, pageWidth - margin, y);

  y += 6;

  // Customer & Order Information Box (2 Columns)
  const colWidth = (pageWidth - margin * 2 - 6) / 2;

  // Box 1: Billed To
  doc.setFillColor(...lightBg);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, colWidth, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...primaryColor);
  doc.text('BILLED TO / CUSTOMER DETAILS', margin + 3, y + 5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...textColor);
  const custName = invoice.customerName || order.customerName || '—';
  doc.text(custName.length > 35 ? custName.slice(0, 35) + '...' : custName, margin + 3, y + 10.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...mutedColor);
  doc.text(`GST No: ${invoice.gstNo || 'Unregistered'}`, margin + 3, y + 15);

  const addrText = (invoice.billingAddress || invoice.shippingAddress || 'Address on record').split('\n')[0];
  doc.text(`Address: ${addrText.length > 40 ? addrText.slice(0, 40) + '...' : addrText}`, margin + 3, y + 19.5);
  doc.text(`Division / Branch: ${order.division || 'General'}`, margin + 3, y + 24);

  // Box 2: Order Reference
  const rightColX = margin + colWidth + 6;
  doc.setFillColor(...lightBg);
  doc.roundedRect(rightColX, y, colWidth, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...primaryColor);
  doc.text('ORDER & REFERENCE DETAILS', rightColX + 3, y + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...textColor);
  doc.text(`Order ID / Ref: `, rightColX + 3, y + 10.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`${order.orderNumber || order.orderId || invoice.orderId || '—'}`, rightColX + 24, y + 10.5);

  doc.setFont('helvetica', 'normal');
  doc.text(`Order Date: ${formatDisplayDate(order.orderDate) || '—'}`, rightColX + 3, y + 15);
  doc.text(`Quotation Ref: ${order.quotationNo || '—'}`, rightColX + 3, y + 19.5);
  doc.text(`Payment Terms: ${invoice.paymentTerms || order.paymentTerms || 'Standard'}`, rightColX + 3, y + 24);
  doc.text(`Terms of Delivery: ${order.termsOfDelivery || 'Standard'}`, rightColX + 3, y + 28.5);

  y += 38;

  // Line Items Table
  const tableData = items.map((item, idx) => {
    const qty = Number(item.quantity || item.requiredQty || item.orderedQty || 0);
    const price = Number(item.unitPrice || 0);
    const gstRate = Number(item.gstRate || 0);
    const basic = qty * price;
    const gstAmt = (basic * gstRate) / 100;
    const total = Number(item.totalAmount || (basic + gstAmt));

    return [
      String(idx + 1),
      item.partNo || '—',
      item.description || '—',
      formatNumber(qty),
      formatCurrency(price),
      gstRate > 0 ? `${gstRate}%` : '0%',
      formatCurrency(total),
    ];
  });

  autoTable(doc, {
    startY: y,
    head: [['#', 'Part No', 'Description', 'Qty', 'Unit Price', 'GST %', 'Total Amount']],
    body: tableData.length > 0 ? tableData : [['1', 'N/A', 'Invoice Item', '1', formatCurrency(invoice.totalInvoiceAmount || 0), '0%', formatCurrency(invoice.totalInvoiceAmount || 0)]],
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: {
      fillColor: [30, 41, 59], // Slate 800 (#1E293B)
      textColor: [255, 255, 255],
      fontSize: 8.5,
      fontStyle: 'bold',
      halign: 'left',
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 32, fontStyle: 'bold' },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 16, halign: 'right' },
      4: { cellWidth: 26, halign: 'right' },
      5: { cellWidth: 16, halign: 'center' },
      6: { cellWidth: 30, halign: 'right', fontStyle: 'bold' },
    },
    styles: {
      fontSize: 8,
      cellPadding: 2.5,
      textColor: [30, 41, 59],
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
  });

  // Get position after table
  y = doc.lastAutoTable.finalY + 6;

  // Financial Totals Box
  const basicAmt = Number(invoice.basicAmount || invoice.totalInvoiceAmount || 0);
  const gstAmt = Number(invoice.gstAmount || 0);
  const totalAmt = Number(invoice.totalInvoiceAmount || (basicAmt + gstAmt));

  // Right Aligned Summary Box
  const summaryWidth = 75;
  const summaryX = pageWidth - margin - summaryWidth;

  doc.setFillColor(...lightBg);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(summaryX, y, summaryWidth, 26, 2, 2, 'FD');

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...textColor);

  doc.text('Subtotal (Basic):', summaryX + 3, y + 6);
  doc.text(formatCurrency(basicAmt), summaryX + summaryWidth - 3, y + 6, { align: 'right' });

  doc.text('GST Amount:', summaryX + 3, y + 11.5);
  doc.text(formatCurrency(gstAmt), summaryX + summaryWidth - 3, y + 11.5, { align: 'right' });

  doc.setDrawColor(203, 213, 225);
  doc.line(summaryX + 3, y + 15, summaryX + summaryWidth - 3, y + 15);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...primaryColor);
  doc.text('Grand Total:', summaryX + 3, y + 21);
  doc.text(formatCurrency(totalAmt), summaryX + summaryWidth - 3, y + 21, { align: 'right' });

  // Amount in Words (Left Side)
  const wordsX = margin;
  const wordsWidth = pageWidth - margin * 2 - summaryWidth - 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...textColor);
  doc.text('Amount in Words:', wordsX, y + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...mutedColor);
  const wordsText = numberToWords(totalAmt);
  const splitWords = doc.splitTextToSize(wordsText, wordsWidth);
  doc.text(splitWords, wordsX, y + 9.5);

  y += 34;

  // Payment Instructions & Signatory Section
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...textColor);
  doc.text('Terms & Payment Instructions:', margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...mutedColor);
  doc.text('1. Payment is due as per agreed terms.\n2. Please mention Invoice No in bank remittance ref.\n3. Subject to Pune jurisdiction.', margin, y + 4);

  // Signatory Box
  const sigX = pageWidth - margin - 55;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...textColor);
  doc.text('For O2D BUSINESS PROCESS', sigX, y, { align: 'left' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('Authorized Signatory', sigX, y + 16, { align: 'left' });

  // Bottom Footer
  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text('This is a computer-generated Tax Invoice and requires no physical signature.', pageWidth / 2, pageHeight - 8, { align: 'center' });

  // File Download
  const filename = `Invoice-${invoice.invoiceNumber || invoice.invoiceId || 'Record'}.pdf`;
  doc.save(filename);
}
