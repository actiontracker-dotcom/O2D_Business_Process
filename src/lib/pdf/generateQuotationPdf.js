import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { numberToWords } from './generateInvoicePdf.js';

function formatNum(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));
}

function formatDateDisplay(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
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

async function getFooterBase64() {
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
          resolve(canvas.toDataURL('image/png'));
        } catch (_) {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = '/Quotation footer.png';
    });
  } else {
    try {
      const fs = require('fs');
      const path = require('path');
      const filePath = path.join(process.cwd(), 'public', 'Quotation footer.png');
      if (fs.existsSync(filePath)) {
        const buf = fs.readFileSync(filePath);
        return `data:image/png;base64,${buf.toString('base64')}`;
      }
    } catch (_) {}
  }
  return null;
}

/**
 * Generates an exact replica of the Quotation PDF format as per demo PDF.
 */
export async function generateQuotationPdf(order = {}, items = [], customer = {}, options = {}) {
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
  const midX = 115;

  doc.setLineWidth(0.3);
  doc.setDrawColor(0, 0, 0);
  doc.setTextColor(0, 0, 0);

  // Load Company Logo & Footer Image
  const [logoBase64, footerBase64] = await Promise.all([
    getLogoBase64(),
    getFooterBase64(),
  ]);

  // Outer border enclosing full page
  const topY = 10;
  const bottomMargin = 287;
  doc.rect(leftX, topY, contentWidth, bottomMargin - topY);

  // ---------------------------------------------------------------------------
  // 1. TOP SELLER HEADER & LOGO (Y: 10mm -> 32mm)
  // ---------------------------------------------------------------------------
  if (logoBase64) {
    try {
      doc.addImage(logoBase64, 'JPEG', leftX + 2, topY + 2, 16, 18);
    } catch (_) {}
  }

  const sellerTextX = leftX + 20;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('DEEPSIKHA ENTERPRISES', sellerTextX, topY + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text('29-B, KEDIA BUSINESS PARK, DURG ROAD, TATIBANDH, RAIPUR (C.G) PIN-492099', sellerTextX, topY + 10.5);
  doc.text('Mob: 89590-00021, 89590-00061, 8959860000', sellerTextX, topY + 14.5);
  doc.text('Email: deepsikha.ent@gmail.com   website: www.deepsikha.in', sellerTextX, topY + 18.5);

  const titleBoxY = topY + 22;
  doc.rect(leftX, titleBoxY, contentWidth, 8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('QUOTATION (Original)', pageWidth / 2, titleBoxY + 5.5, { align: 'center' });

  // ---------------------------------------------------------------------------
  // 2. CUSTOMER & QUOTATION METADATA GRID (Y: 40mm -> 82mm)
  // ---------------------------------------------------------------------------
  const gridTopY = titleBoxY + 8;
  const gridBottomY = 82;
  doc.rect(leftX, gridTopY, contentWidth, gridBottomY - gridTopY);
  doc.line(midX, gridTopY, midX, gridBottomY); // Divider between Left Customer and Right Quotation Info

  // --- LEFT COLUMN: CUSTOMER INFORMATION ---
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  let cY = gridTopY + 4.5;
  const custName = customer.customerName || order.customerName || 'Customer Name';
  doc.setFont('helvetica', 'bold');
  doc.text('Customer Name', leftX + 2, cY);
  doc.text(':-', leftX + 26, cY);
  doc.text(doc.splitTextToSize(custName, 75), leftX + 30, cY);
  cY += 4.5;

  doc.setFont('helvetica', 'bold');
  doc.text('Address', leftX + 2, cY);
  doc.text(':-', leftX + 26, cY);
  doc.setFont('helvetica', 'normal');
  const fullAddr = (customer.address || customer.fullAddressWithGST || customer.fullAddress || order.address || order.billingAddress || 'Raipur, Chhattisgarh').replace(/\n/g, ', ');
  const splitAddr = doc.splitTextToSize(fullAddr, 75);
  doc.text(splitAddr, leftX + 30, cY);
  cY += Math.max(7, splitAddr.length * 3.5);

  doc.setFont('helvetica', 'bold');
  doc.text('GSTIN/UIN', leftX + 2, cY);
  doc.text(':-', leftX + 26, cY);
  doc.setFont('helvetica', 'normal');
  doc.text(customer.gstNo || order.gstNo || '22ARCPS2911B2ZF', leftX + 30, cY);
  cY += 4.5;

  doc.setFont('helvetica', 'bold');
  doc.text('State Name', leftX + 2, cY);
  doc.text(':-', leftX + 26, cY);
  doc.setFont('helvetica', 'normal');
  doc.text(`${customer.stateName || 'Chhattisgarh'}   Code :- ${customer.stateCode || '22'}`, leftX + 30, cY);
  cY += 4.5;

  doc.setFont('helvetica', 'bold');
  doc.text('Kind Attn', leftX + 2, cY);
  doc.text(':-', leftX + 26, cY);
  doc.setFont('helvetica', 'normal');
  doc.text(customer.contactPerson || order.salesPerson || 'Mr Vijay Garat', leftX + 30, cY);
  cY += 4.5;

  doc.setFont('helvetica', 'bold');
  doc.text('Contact Number', leftX + 2, cY);
  doc.text(':-', leftX + 26, cY);
  doc.setFont('helvetica', 'normal');
  doc.text(customer.contactNumber || order.contactNumber || '88151 11250', leftX + 30, cY);

  // --- RIGHT COLUMN: QUOTATION METADATA ---
  let rY = gridTopY + 4.5;
  const quotNo = order.quotationNo || `DEEP/M-SPR/26-27/Q000354`;
  const quotDate = formatDateDisplay(order.quotationDate || order.orderDate);

  doc.setFont('helvetica', 'bold');
  doc.text('Quotation No.', midX + 2, rY);
  doc.text(':', midX + 26, rY);
  doc.text(quotNo, midX + 29, rY);
  rY += 5;

  doc.text('Quotation Dt.', midX + 2, rY);
  doc.text(':', midX + 26, rY);
  doc.setFont('helvetica', 'normal');
  doc.text(quotDate, midX + 29, rY);
  rY += 5;

  doc.setFont('helvetica', 'bold');
  doc.text('Partyref No.', midX + 2, rY);
  doc.text(':', midX + 26, rY);
  doc.setFont('helvetica', 'normal');
  doc.text(order.customerPoNo || '—', midX + 29, rY);
  rY += 5;

  doc.setFont('helvetica', 'bold');
  doc.text('Partyref Dt.', midX + 2, rY);
  doc.text(':', midX + 26, rY);
  doc.setFont('helvetica', 'normal');
  doc.text(formatDateDisplay(order.customerPoDate) || '—', midX + 29, rY);

  // ---------------------------------------------------------------------------
  // 3. SALUTATION LINE (Y: 82mm -> 90mm)
  // ---------------------------------------------------------------------------
  const salutationY = gridBottomY;
  doc.rect(leftX, salutationY, contentWidth, 8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('Dear Sir,', leftX + 2, salutationY + 3.5);
  doc.setFont('helvetica', 'normal');
  doc.text('We are Please to Quote our Best Price as Below', leftX + 2, salutationY + 6.5);

  // ---------------------------------------------------------------------------
  // 4. PRODUCT DETAILS TABLE (Y: 90mm -> ~170mm)
  // ---------------------------------------------------------------------------
  const itemTableData = [];
  let calcBasicTotal = 0;
  let calcGstTotal = 0;

  items.forEach((item, idx) => {
    const qty = Number(item.quantity || item.requiredQty || item.orderedQty || 1);
    const rate = Number(item.unitPrice || item.rate || item.otherRate || 0);
    const disc = Number(item.discount || item.disc || 0);

    let basic = Number(item.basicAmount || 0);
    if (basic <= 0) {
      basic = qty * rate * (1 - disc / 100);
    }

    const gstRate = Number(item.gstRate || 18);
    let gstAmt = Number(item.gstAmount || 0);
    if (gstAmt <= 0) {
      gstAmt = (basic * gstRate) / 100;
    }

    calcBasicTotal += basic;
    calcGstTotal += gstAmt;

    itemTableData.push([
      String(idx + 1),
      item.partNo || '1619 3773 01',
      item.description || item.partName || item.partDescriptions || 'RUBBER BUFFER-ENGINE SUPPORT',
      item.hsnCode || '73269099',
      item.uom || item.unit || 'Nos',
      `${gstRate}`,
      formatNum(qty),
      formatNum(rate),
      disc > 0 ? `${disc}%` : '—',
      formatNum(basic),
    ]);
  });

  if (itemTableData.length === 0) {
    calcBasicTotal = Number(order.orderValue || 13136.60);
    calcGstTotal = Number(order.gstAmount || 2364.58);

    itemTableData.push([
      '1', '1619 3773 01', 'RUBBER BUFFER-ENGINE SUPPORT', '73269099', 'Nos', '18', '4', '3,457.00', '5%', formatNum(calcBasicTotal)
    ]);
  }

  autoTable(doc, {
    startY: salutationY + 8,
    head: [['SN', 'Part No.', 'Descriptions', 'HSN Code', 'UOM', 'GST (%)', 'Quantity', 'Rate', 'Disc.', 'Amount']],
    body: itemTableData,
    margin: { left: leftX, right: pageWidth - rightX },
    theme: 'plain',
    tableLineColor: [0, 0, 0],
    tableLineWidth: 0.3,
    headStyles: {
      fillColor: [245, 245, 245],
      textColor: [0, 0, 0],
      fontSize: 7.5,
      fontStyle: 'bold',
      lineWidth: 0.3,
      lineColor: [0, 0, 0],
      halign: 'center',
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 22, halign: 'center', fontStyle: 'bold' },
      2: { cellWidth: 55, halign: 'left' },
      3: { cellWidth: 18, halign: 'center' },
      4: { cellWidth: 12, halign: 'center' },
      5: { cellWidth: 14, halign: 'center' },
      6: { cellWidth: 14, halign: 'right' },
      7: { cellWidth: 16, halign: 'right' },
      8: { cellWidth: 11, halign: 'center' },
      9: { cellWidth: 20, halign: 'right', fontStyle: 'bold' },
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

  // ---------------------------------------------------------------------------
  // 5. SUMMARY / TOTALS BOX (Y: ~170mm)
  // ---------------------------------------------------------------------------
  const sgstAmt = calcGstTotal / 2;
  const cgstAmt = calcGstTotal / 2;
  const grandTotal = Math.round(calcBasicTotal + calcGstTotal);

  const totalsBoxX = midX + 10;
  const totalsBoxY = tableY;
  const totalsBoxHeight = 24;

  doc.rect(leftX, totalsBoxY, contentWidth, totalsBoxHeight);
  doc.line(totalsBoxX, totalsBoxY, totalsBoxX, totalsBoxY + totalsBoxHeight);

  // Left Declaration Text
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('Declaration', leftX + 2, totalsBoxY + 3.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  const declText = 'Certified that the particulars given are true & correct & the amount Indicated represents the price actually charged & that there is no flow of Additional consideration directly or indirectly from the buyer.';
  doc.text(doc.splitTextToSize(declText, 110), leftX + 2, totalsBoxY + 7);

  // Right Calculations List
  let calcY = totalsBoxY + 4.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);

  doc.text('Material Value', totalsBoxX + 2, calcY);
  doc.text(formatNum(calcBasicTotal), rightX - 3, calcY, { align: 'right' });
  calcY += 4.5;

  doc.text('SGST @ 9%', totalsBoxX + 2, calcY);
  doc.text(formatNum(sgstAmt), rightX - 3, calcY, { align: 'right' });
  calcY += 4.5;

  doc.text('CGST @ 9%', totalsBoxX + 2, calcY);
  doc.text(formatNum(cgstAmt), rightX - 3, calcY, { align: 'right' });
  calcY += 5;

  doc.setFontSize(8.5);
  doc.text('TOTAL VALUE', totalsBoxX + 2, calcY);
  doc.text(formatNum(grandTotal), rightX - 3, calcY, { align: 'right' });

  tableY += totalsBoxHeight;

  // ---------------------------------------------------------------------------
  // 6. AMOUNT IN WORDS BOX (Y: ~192mm)
  // ---------------------------------------------------------------------------
  doc.rect(leftX, tableY, contentWidth, 10);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('Amount Chargeable (in words)', leftX + 2, tableY + 3.5);
  doc.text('(E. & O.E.)', rightX - 2, tableY + 3.5, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(numberToWords(grandTotal), leftX + 2, tableY + 7.5);

  tableY += 10;

  // ---------------------------------------------------------------------------
  // 7. PRINCIPAL PRICE NOTE (Y: ~202mm)
  // ---------------------------------------------------------------------------
  doc.rect(leftX, tableY, contentWidth, 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('Price Quoted are as per current list of our principal any changes in price will be applicable at the time of delivery.', leftX + 2, tableY + 4.5);

  tableY += 7;

  // ---------------------------------------------------------------------------
  // 8. TERMS & CONDITIONS AND FOOTER IMAGE / GRID (Y: ~225mm -> ~262mm)
  // ---------------------------------------------------------------------------
  const footerImgHeight = 35.5; // Exact natural height matching 5.344 aspect ratio (190mm / 5.344)
  const footerImgY = Math.max(tableY + 2, bottomMargin - footerImgHeight - 12);

  if (footerBase64) {
    try {
      doc.addImage(footerBase64, 'PNG', leftX, footerImgY, contentWidth, footerImgHeight);
      doc.rect(leftX, footerImgY, contentWidth, footerImgHeight);
    } catch (_) {
      renderVectorFooter(doc, leftX, rightX, midX, footerImgY, 35.5, bottomMargin, order, customer);
    }
  } else {
    renderVectorFooter(doc, leftX, rightX, midX, footerImgY, 35.5, bottomMargin, order, customer);
  }

  // Redraw outer page border so left & right borders stay continuous and crisp over image edges
  doc.rect(leftX, topY, contentWidth, bottomMargin - topY);

  // Save / Print / Return
  const filename = `Quotation-${quotNo.replace(/[/\\?%*:|"<>]/g, '_')}.pdf`;

  if (options.print) {
    doc.autoPrint();
    const blobUrl = doc.output('bloburl');
    const printWindow = window.open(blobUrl, '_blank');
    if (printWindow) {
      printWindow.focus();
    }
  } else if (options.save !== false) {
    doc.save(filename);
  }

  return doc;
}

function renderVectorFooter(doc, leftX, rightX, midX, termsBoxY, termsBoxHeight, bottomMargin, order, customer) {
  doc.rect(leftX, termsBoxY, 190, termsBoxHeight);
  doc.line(midX + 5, termsBoxY, midX + 5, termsBoxY + termsBoxHeight);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('TERMS & CONDITIONS :', leftX + 2, termsBoxY + 4.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  let tY = termsBoxY + 9;

  doc.text('PAYMENT', leftX + 2, tY);
  doc.text(':', leftX + 28, tY);
  doc.setFont('helvetica', 'normal');
  doc.text(order.paymentTerms || customer.paymentTerms || '100% Against PI', leftX + 31, tY);
  tY += 4;

  doc.setFont('helvetica', 'bold');
  doc.text('VALIDITY', leftX + 2, tY);
  doc.text(':', leftX + 28, tY);
  doc.setFont('helvetica', 'normal');
  doc.text(order.validity || customer.validity || customer.quotationValidity || '30 Days', leftX + 31, tY);
  tY += 4;

  doc.setFont('helvetica', 'bold');
  doc.text('DESPATCH', leftX + 2, tY);
  doc.text(':', leftX + 28, tY);
  doc.setFont('helvetica', 'normal');
  doc.text('By road on to pay Basis, EX-SHOP', leftX + 31, tY);
  tY += 4;

  doc.setFont('helvetica', 'bold');
  doc.text('GST', leftX + 2, tY);
  doc.text(':', leftX + 28, tY);
  doc.setFont('helvetica', 'normal');
  doc.text('As Above', leftX + 31, tY);
  tY += 4;

  doc.setFont('helvetica', 'bold');
  doc.text('DELIVERY', leftX + 2, tY);
  doc.text(':', leftX + 28, tY);
  doc.setFont('helvetica', 'normal');
  doc.text(order.termsOfDelivery || customer.termsOfDelivery || 'Ex Stock', leftX + 31, tY);
  tY += 4;

  doc.setFont('helvetica', 'bold');
  doc.text('Contact Person', leftX + 2, tY);
  doc.text(':', leftX + 28, tY);
  doc.setFont('helvetica', 'normal');
  doc.text('Mr Mithun Bhadra (7974674904)', leftX + 31, tY);

  const bankX = midX + 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('BANK DETAILS :-', bankX, termsBoxY + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('ICICI Bank, CIVIL LINE BRANCH, RAIPUR', bankX, termsBoxY + 8.5);
  doc.text('IFSC CODE - ICIC0000161', bankX, termsBoxY + 12.5);
  doc.text('A/C NO - 016105000160', bankX, termsBoxY + 16.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('For DEEPSIKHA ENTERPRISES', rightX - 2, termsBoxY + termsBoxHeight - 12, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('Authorised Signatory', rightX - 2, termsBoxY + termsBoxHeight - 4, { align: 'right' });
}
