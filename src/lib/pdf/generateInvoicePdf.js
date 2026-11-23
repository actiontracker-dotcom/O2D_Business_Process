import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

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

function formatNum(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));
}

function formatDateDisplay(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d.getDate()).padStart(2, '0')}-${months[d.getMonth()]}-${String(d.getFullYear()).slice(-2)}`;
}

async function getLogoBase64() {
  if (typeof window !== 'undefined') {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'Anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          resolve(canvas.toDataURL('image/jpeg'));
        } catch (_) {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = '/logo.jpeg';
    });
  } else {
    try {
      const fs = require('fs');
      const path = require('path');
      const filePath = path.join(process.cwd(), 'public', 'logo.jpeg');
      if (fs.existsSync(filePath)) {
        const buf = fs.readFileSync(filePath);
        return `data:image/jpeg;base64,${buf.toString('base64')}`;
      }
    } catch (_) {}
  }
  return null;
}

/**
 * Generates an exact visual replica of the reference GST Sale Invoice PDF.
 */
export async function generateInvoicePdf(invoice = {}, order = {}, items = [], options = {}) {
  const DocClass = jsPDF.jsPDF || jsPDF;
  const doc = new DocClass({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = 210;
  const leftX = 10;
  const rightX = 200;
  const contentWidth = 190;
  const midX = 115; // Vertical dividing line between seller & buyer metadata

  doc.setLineWidth(0.3);
  doc.setDrawColor(0, 0, 0);
  doc.setTextColor(0, 0, 0);

  // Load Logo
  const logoBase64 = await getLogoBase64();

  // Outer border enclosing full page
  const topY = 10;
  const bottomMargin = 287;
  doc.rect(leftX, topY, contentWidth, bottomMargin - topY);

  // ---------------------------------------------------------------------------
  // 1. TOP HEADER TITLE & IRN BOX (Y: 10mm -> 32mm)
  // ---------------------------------------------------------------------------
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Tax Invoice', pageWidth / 2, topY + 5, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('e-Invoice', rightX - 3, topY + 5, { align: 'right' });

  // Sub-box for IRN / Ack Details
  const irnBoxY = topY + 7;
  const irnBoxHeight = 15;
  doc.rect(leftX, irnBoxY, contentWidth, irnBoxHeight);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('IRN', leftX + 2, irnBoxY + 4);
  doc.text(':', leftX + 18, irnBoxY + 4);
  doc.setFont('helvetica', 'normal');
  const irnVal = invoice.irn || '52b62d5ac204154c64772f961f699ac1f2cd60ac6-9b3b6a5b6783f20e13e90c0';
  doc.text(doc.splitTextToSize(irnVal, 130), leftX + 21, irnBoxY + 4);

  doc.setFont('helvetica', 'bold');
  doc.text('Ack No.', leftX + 2, irnBoxY + 9);
  doc.text(':', leftX + 18, irnBoxY + 9);
  doc.setFont('helvetica', 'normal');
  doc.text(invoice.ackNo || '182624191143732', leftX + 21, irnBoxY + 9);

  doc.setFont('helvetica', 'bold');
  doc.text('Ack Date', leftX + 2, irnBoxY + 13);
  doc.text(':', leftX + 18, irnBoxY + 13);
  doc.setFont('helvetica', 'normal');
  doc.text(formatDateDisplay(invoice.ackDate || invoice.invoiceDate) || '23-Oct-26', leftX + 21, irnBoxY + 13);

  // ---------------------------------------------------------------------------
  // 2. SELLER & BUYER GRID (Y: 32mm -> 110mm)
  // ---------------------------------------------------------------------------
  const gridTopY = irnBoxY + irnBoxHeight;
  const gridBottomY = 110;
  doc.line(midX, gridTopY, midX, gridBottomY); // Central vertical divider

  // --- LEFT COLUMN: SELLER, SHIP TO, BILL TO ---
  // A. Seller Info
  if (logoBase64) {
    try {
      doc.addImage(logoBase64, 'JPEG', leftX + 2, gridTopY + 2, 16, 18);
    } catch (_) {}
  }

  const sellerTextX = leftX + 20;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('DEEPSIKHA ENTERPRISES', sellerTextX, gridTopY + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('Plot No.29(B) ,Kedia Business Park', sellerTextX, gridTopY + 8);
  doc.text('Durg Road,Tatibandh, Raipur (C.G.)-492099', sellerTextX, gridTopY + 11.5);
  doc.text('UDYAM : UDYAM-CG-14-0005767 (Small/Traders)', sellerTextX, gridTopY + 15);
  doc.text('GSTIN/UIN: 22AABFD7337E1ZW', sellerTextX, gridTopY + 18.5);
  doc.text('State Name : Chhattisgarh, Code : 22', sellerTextX, gridTopY + 22);
  doc.text('E-Mail : deepsikha.ent@gmail.com', sellerTextX, gridTopY + 25.5);

  // Divider Line
  const shipToY = gridTopY + 28;
  doc.line(leftX, shipToY, midX, shipToY);

  // B. Consignee (Ship to)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('Consignee (Ship to)', leftX + 2, shipToY + 3.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  const shipCustomer = invoice.shippingCustomer || invoice.customerName || order.customerName || 'SAMBHAVI ENERAGY & COAL BENEFICATION PVT.LTD.';
  doc.text(doc.splitTextToSize(shipCustomer, 100), leftX + 2, shipToY + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  const shipAddr = (invoice.shippingAddress || 'VILLAGE- GATORI, NAWAGOAN, DIST-BILASPUR, CHHATISGARH').split('\n');
  let currentY = shipToY + 10.5;
  shipAddr.forEach((line) => {
    doc.text(line, leftX + 2, currentY);
    currentY += 3.5;
  });

  doc.text('GSTIN/UIN', leftX + 2, shipToY + 20);
  doc.text(':', leftX + 24, shipToY + 20);
  doc.text(invoice.gstNo || order.gstNo || '22AALCS5140B2ZT', leftX + 27, shipToY + 20);

  doc.text('State Name', leftX + 2, shipToY + 23.5);
  doc.text(':', leftX + 24, shipToY + 23.5);
  doc.text(invoice.stateName || 'Chhattisgarh, Code : 22', leftX + 27, shipToY + 23.5);

  // Divider Line
  const billToY = shipToY + 26;
  doc.line(leftX, billToY, midX, billToY);

  // C. Buyer (Bill to)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('Buyer (Bill to)', leftX + 2, billToY + 3.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  const billCustomer = invoice.customerName || order.customerName || 'SAMBHAVI ENERAGY & COAL BENEFICATION PVT.LTD.';
  doc.text(doc.splitTextToSize(billCustomer, 100), leftX + 2, billToY + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  const billAddr = (invoice.billingAddress || invoice.shippingAddress || 'VILLAGE- GATORI, NAWAGOAN, DIST-BILASPUR, CHHATISGARH').split('\n');
  currentY = billToY + 10.5;
  billAddr.forEach((line) => {
    doc.text(line, leftX + 2, currentY);
    currentY += 3.5;
  });

  doc.text('GSTIN/UIN', leftX + 2, billToY + 20);
  doc.text(':', leftX + 24, billToY + 20);
  doc.text(invoice.gstNo || order.gstNo || '22AALCS5140B2ZT', leftX + 27, billToY + 20);

  doc.text('State Name', leftX + 2, billToY + 23.5);
  doc.text(':', leftX + 24, billToY + 23.5);
  doc.text(invoice.stateName || 'Chhattisgarh, Code : 22', leftX + 27, billToY + 23.5);

  // --- RIGHT COLUMN: ORDER METADATA GRID ---
  const metaCol2X = 158;
  const metaRows = [
    {
      l1: 'Invoice No.', v1: invoice.invoiceNumber || invoice.invoiceId || '49187', v1Bold: true,
      l2: 'Dated', v2: formatDateDisplay(invoice.invoiceDate) || '23-Oct-26', v2Bold: true
    },
    {
      l1: 'Delivery Note', v1: invoice.deliveryNote || '', v1Bold: false,
      l2: 'Mode/Terms of Payment', v2: invoice.paymentTerms || order.paymentTerms || '100% AGAINST PI', v2Bold: true
    },
    {
      l1: 'Reference No. & Date.', v1: order.quotationNo ? `${order.quotationNo} dt. ${formatDateDisplay(order.orderDate)}` : 'SECBPL/PO/26-27/00027 dt. 23-Oct-26', v1Bold: true,
      l2: 'Other References', v2: invoice.otherReferences || '', v2Bold: false
    },
    {
      l1: "Buyer's Order No.", v1: order.customerPoNo || order.orderNumber || order.orderId || 'SECBPL/PO/26-27/00027', v1Bold: true,
      l2: 'Dated', v2: formatDateDisplay(order.customerPoDate || order.orderDate) || '29-Sep-26', v2Bold: true
    },
    {
      l1: 'Dispatch Doc No.', v1: invoice.dispatchDocNo || '4602 DT-23-10-26', v1Bold: true,
      l2: 'Delivery Note Date', v2: formatDateDisplay(invoice.deliveryNoteDate) || '', v2Bold: false
    },
    {
      l1: 'Dispatched through', v1: invoice.dispatchedThrough || 'TIWARI TRANSPORT', v1Bold: true,
      l2: 'Destination', v2: invoice.destination || 'BILASPUR', v2Bold: true
    },
  ];

  doc.line(metaCol2X, gridTopY, metaCol2X, gridTopY + 66); // Divider between Right Sub-columns

  let rY = gridTopY;
  metaRows.forEach((row, i) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(row.l1, midX + 2, rY + 3.5);
    doc.setFont('helvetica', row.v1Bold ? 'bold' : 'normal');
    doc.setFontSize(7.5);
    doc.text(doc.splitTextToSize(row.v1, 38), midX + 2, rY + 7);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(row.l2, metaCol2X + 2, rY + 3.5);
    doc.setFont('helvetica', row.v2Bold ? 'bold' : 'normal');
    doc.setFontSize(7.5);
    doc.text(doc.splitTextToSize(row.v2, 38), metaCol2X + 2, rY + 7);

    rY += 11;
    doc.line(midX, rY, rightX, rY);
  });

  // Terms of Delivery Section
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('Terms of Delivery', midX + 2, rY + 3.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  const termsDel = order.termsOfDelivery || 'ORDER BY- MR. SURESH KUMAR YADAV\nMO-96441 27000\nCORRECT PO NO-SECBPL/PO/26-27/00027\nDATE-28-09-2026';
  const splitTerms = doc.splitTextToSize(termsDel, 80);
  doc.text(splitTerms, midX + 2, rY + 7);

  doc.line(leftX, gridBottomY, rightX, gridBottomY);

  // ---------------------------------------------------------------------------
  // 3. GOODS ITEM TABLE (Y: 110mm -> 180mm)
  // ---------------------------------------------------------------------------
  const itemTableData = [];
  let calcBasicTotal = 0;
  let calcGstTotal = 0;

  items.forEach((item, idx) => {
    const qty = Number(item.quantity || item.requiredQty || item.orderedQty || 1);
    const rate = Number(item.unitPrice || item.rate || 0);
    const disc = Number(item.discount || 0);
    const basic = Number(item.basicAmount || (qty * rate * (1 - disc / 100)));
    const gstRate = Number(item.gstRate || 18);
    const gstAmt = Number(item.gstAmount || ((basic * gstRate) / 100));

    calcBasicTotal += basic;
    calcGstTotal += gstAmt;

    itemTableData.push([
      String(idx + 1),
      item.description || item.partName || '1092 9085 27 (BOV ASSY KIT)',
      item.hsnCode || '84814000',
      item.partNo || '—',
      `${formatNum(qty)} ${item.uom || 'NOS'}`,
      formatNum(rate),
      item.uom || 'NOS',
      disc > 0 ? `${disc} %` : '—',
      formatNum(basic),
    ]);
  });

  if (itemTableData.length === 0) {
    calcBasicTotal = Number(invoice.basicAmount || invoice.totalInvoiceAmount || 9215);
    calcGstTotal = Number(invoice.gstAmount || 1658.7);
    itemTableData.push([
      '1', '1092 9085 27 (BOV ASSY KIT)', '84814000', '—', '1 NOS', '9,700.00', 'NOS', '5 %', formatNum(calcBasicTotal)
    ]);
  }

  // Tax lines inside table
  const cgstAmt = calcGstTotal / 2;
  const sgstAmt = calcGstTotal / 2;
  const subtotalWithTax = calcBasicTotal + calcGstTotal;
  const grandTotalRounded = Math.round(subtotalWithTax);
  const roundOff = Math.round((grandTotalRounded - subtotalWithTax) * 100) / 100;

  itemTableData.push(['', 'CGST OUTPUT', '', '', '', '', '', '', formatNum(cgstAmt)]);
  itemTableData.push(['', 'SGST OUTPUT', '', '', '', '', '', '', formatNum(sgstAmt)]);
  if (Math.abs(roundOff) > 0) {
    itemTableData.push(['', 'R/O', '', '', '', '', '', '', roundOff.toFixed(2)]);
  }

  autoTable(doc, {
    startY: gridBottomY,
    head: [['Sl No.', 'Description of Goods', 'HSN/SAC', 'Part No.', 'Quantity', 'Rate', 'per', 'Disc. %', 'Amount']],
    body: itemTableData,
    margin: { left: leftX, right: pageWidth - rightX },
    theme: 'plain',
    tableLineColor: [0, 0, 0],
    tableLineWidth: 0.3,
    headStyles: {
      fillColor: [255, 255, 255],
      textColor: [0, 0, 0],
      fontSize: 7.5,
      fontStyle: 'bold',
      lineWidth: 0.3,
      lineColor: [0, 0, 0],
      halign: 'center',
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 62, halign: 'left', fontStyle: 'bold' },
      2: { cellWidth: 18, halign: 'center' },
      3: { cellWidth: 18, halign: 'center' },
      4: { cellWidth: 18, halign: 'right' },
      5: { cellWidth: 18, halign: 'right' },
      6: { cellWidth: 10, halign: 'center' },
      7: { cellWidth: 12, halign: 'right' },
      8: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
    },
    styles: {
      fontSize: 7.5,
      cellPadding: 1.8,
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: 0.3,
    },
  });

  let tableY = doc.lastAutoTable.finalY;

  // Table Total Row
  doc.rect(leftX, tableY, contentWidth, 7);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('Total', leftX + 60, tableY + 4.5);
  doc.text(`${formatNum(items.length || 1)} NOS`, leftX + 130, tableY + 4.5, { align: 'right' });
  doc.text(`₹ ${formatNum(grandTotalRounded)}`, rightX - 2, tableY + 4.5, { align: 'right' });

  tableY += 7;

  // ---------------------------------------------------------------------------
  // 4. AMOUNT IN WORDS BOX (Y: ~187mm)
  // ---------------------------------------------------------------------------
  doc.rect(leftX, tableY, contentWidth, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('Amount Chargeable (in words)', leftX + 2, tableY + 3.5);
  doc.text('E. & O.E', rightX - 2, tableY + 3.5, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(numberToWords(grandTotalRounded), leftX + 2, tableY + 8);

  tableY += 11;

  // ---------------------------------------------------------------------------
  // 5. HSN/SAC TAX BREAKDOWN TABLE (Y: ~198mm)
  // ---------------------------------------------------------------------------
  const hsnCode = items[0]?.hsnCode || '84814000';
  const taxTableData = [
    [
      hsnCode,
      formatNum(calcBasicTotal),
      '9%', formatNum(cgstAmt),
      '9%', formatNum(sgstAmt),
      formatNum(calcGstTotal)
    ],
    [
      'Total',
      formatNum(calcBasicTotal),
      '', formatNum(cgstAmt),
      '', formatNum(sgstAmt),
      formatNum(calcGstTotal)
    ]
  ];

  autoTable(doc, {
    startY: tableY,
    head: [
      [
        { content: 'HSN/SAC', rowSpan: 2 },
        { content: 'Taxable Value', rowSpan: 2 },
        { content: 'Central Tax (CGST)', colSpan: 2 },
        { content: 'State Tax (SGST/UTGST)', colSpan: 2 },
        { content: 'Total Tax Amount', rowSpan: 2 }
      ],
      ['Rate', 'Amount', 'Rate', 'Amount']
    ],
    body: taxTableData,
    margin: { left: leftX, right: pageWidth - rightX },
    theme: 'plain',
    tableLineWidth: 0.3,
    tableLineColor: [0, 0, 0],
    headStyles: {
      fillColor: [255, 255, 255],
      textColor: [0, 0, 0],
      fontSize: 7,
      fontStyle: 'bold',
      lineWidth: 0.3,
      lineColor: [0, 0, 0],
      halign: 'center',
      valign: 'middle',
    },
    columnStyles: {
      0: { cellWidth: 28, halign: 'center' },
      1: { cellWidth: 32, halign: 'right' },
      2: { cellWidth: 16, halign: 'center' },
      3: { cellWidth: 28, halign: 'right' },
      4: { cellWidth: 16, halign: 'center' },
      5: { cellWidth: 28, halign: 'right' },
      6: { cellWidth: 42, halign: 'right', fontStyle: 'bold' },
    },
    styles: {
      fontSize: 7,
      cellPadding: 1.5,
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: 0.3,
    },
  });

  tableY = doc.lastAutoTable.finalY;

  // ---------------------------------------------------------------------------
  // 6. TAX AMOUNT IN WORDS BOX (Y: ~225mm)
  // ---------------------------------------------------------------------------
  doc.rect(leftX, tableY, contentWidth, 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('Tax Amount (in words)  :', leftX + 2, tableY + 4.5);
  doc.setFont('helvetica', 'bold');
  doc.text(numberToWords(calcGstTotal), leftX + 34, tableY + 4.5);

  tableY += 7;

  // ---------------------------------------------------------------------------
  // 7. REMARKS, DECLARATION & BANK DETAILS GRID (Y: ~232mm -> 265mm)
  // ---------------------------------------------------------------------------
  const bottomGridY = tableY;
  const bottomGridHeight = 32;
  doc.rect(leftX, bottomGridY, contentWidth, bottomGridHeight);
  doc.line(midX, bottomGridY, midX, bottomGridY + bottomGridHeight);

  // Left: Remarks & Declaration
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('Remarks:', leftX + 2, bottomGridY + 4);
  doc.setFont('helvetica', 'normal');
  doc.text(`BILL NO-${invoice.invoiceNumber || '49187'} DT-${formatDateDisplay(invoice.invoiceDate) || '23-10-2026'}`, leftX + 2, bottomGridY + 8);

  doc.setFont('helvetica', 'bold');
  doc.text('Company\'s PAN', leftX + 2, bottomGridY + 13);
  doc.text(':', leftX + 28, bottomGridY + 13);
  doc.setFont('helvetica', 'normal');
  doc.text('AABFD7337E', leftX + 31, bottomGridY + 13);

  doc.setFont('helvetica', 'bold');
  doc.text('Declaration', leftX + 2, bottomGridY + 18);
  doc.line(leftX + 2, bottomGridY + 18.5, leftX + 18, bottomGridY + 18.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.text('"We declare that this invoice shows the actual price of goods', leftX + 2, bottomGridY + 22.5);
  doc.text('described and that all particulars are true & correct"', leftX + 2, bottomGridY + 26);

  // Right: Company's Bank Details
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('Company\'s Bank Details', midX + 2, bottomGridY + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('Bank Name', midX + 2, bottomGridY + 9);
  doc.text(':', midX + 25, bottomGridY + 9);
  doc.setFont('helvetica', 'bold');
  doc.text(invoice.bankName || 'ICICI BANK LTD.', midX + 28, bottomGridY + 9);

  doc.setFont('helvetica', 'normal');
  doc.text('A/c No.', midX + 2, bottomGridY + 14);
  doc.text(':', midX + 25, bottomGridY + 14);
  doc.setFont('helvetica', 'bold');
  doc.text(invoice.accountNo || '016105000160', midX + 28, bottomGridY + 14);

  doc.setFont('helvetica', 'normal');
  doc.text('Branch & IFS Code', midX + 2, bottomGridY + 19);
  doc.text(':', midX + 25, bottomGridY + 19);
  doc.setFont('helvetica', 'bold');
  doc.text(invoice.ifscCode || 'CIVIL LINES, RAIPUR & ICIC0000161', midX + 28, bottomGridY + 19);

  // ---------------------------------------------------------------------------
  // 8. SIGNATURE & FOOTER (Y: 265mm -> 287mm)
  // ---------------------------------------------------------------------------
  const sigY = bottomGridY + bottomGridHeight;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('for DEEPSIKHA ENTERPRISES', rightX - 2, sigY + 5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('Authorised Signatory', rightX - 2, sigY + 18, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('SUBJECT TO RAIPUR JURISDICTION', pageWidth / 2, bottomMargin - 6, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('This is a Computer Generated Invoice', pageWidth / 2, bottomMargin - 2.5, { align: 'center' });

  // Save / Return PDF
  const filename = `Invoice-${invoice.invoiceNumber || invoice.invoiceId || 'Record'}.pdf`;

  if (options.save !== false) {
    doc.save(filename);
  }

  return doc;
}
