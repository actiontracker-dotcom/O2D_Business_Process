import { NextResponse } from 'next/server';
import { handleApiError, jsonError } from '@/lib/apiHelpers';
import { syncQuotation } from '@/lib/sync/quotationSyncService';

/**
 * POST /api/sync/quotations
 *
 * Server-to-server endpoint. Receives a Won quotation payload from the
 * Quotation Software and syncs it into O2D as Customers + Orders + Order_Items.
 *
 * Authentication: Bearer token via O2D_SYNC_SECRET env var.
 * The Quotation Software sends: Authorization: Bearer <O2D_SYNC_SECRET>
 *
 * Body shape:
 * {
 *   quotationNo: string,        // required — immutable quotation number
 *   customer: {
 *     customerName: string,
 *     gstNo: string,
 *     fullAddressWithGST: string,
 *     address: string,
 *     stateName: string,
 *     stateCode: string,
 *     contactPerson: string,
 *     contactNumber: string,
 *     designation: string,
 *     email: string,
 *     emailCC: string,
 *     location: string,
 *     userID: string,
 *     engineerRemark: string,
 *     division: string,
 *     sourceOfEnquiry: string,
 *     enquiryGeneratedBy: string,
 *     validity: string,
 *     quotationDate: string,
 *     partyRefNo: string,
 *     partyRefDt: string,
 *     quotationValidity: string,
 *     quotationFollowupBy: string,
 *     partNumber: string,
 *     partDescriptions: string,
 *     hsnCode: string,
 *     uom: string,
 *     gstRate: string,
 *     quantity: string,
 *     unitPrice: string,
 *     otherRate: string,
 *     disc: string,
 *     subAmount: string,
 *     totalAmount: string,
 *     basicTotalAmount: string,
 *     availability: string,
 *     priceWEF: string,
 *     liveStock: string,
 *     gstAmount: string,
 *     orderFollowupSummary: string,
 *     nextFollowupDate: string,
 *     numberOfFollowup: string,
 *     nextFollowupStatus: string,
 *     orderStatus: string,
 *     remarkForOrderReceived: string,
 *     orderNumber: string,
 *   },
 *   items: [
 *     {
 *       partNo: string,         // required
 *       description: string,
 *       hsnCode: string,
 *       uom: string,
 *       qty: number,
 *       unitPrice: number,
 *       discount: number,
 *       otherRate: number,
 *       gstRate: number,
 *       itemIndex: number,      // optional — defaults to array index
 *     }
 *   ],
 *   paymentTerms: string,
 *   termsOfDelivery: string,
 *   orderId: string,             // optional — O2D-generated if empty
 *   orderDate: string,           // optional — defaults to today
 *   orderReceivedDate: string,   // optional
 *   expectedDeliveryDate: string,// optional — YYYY-MM-DD
 * }
 */
export async function POST(request) {
  // ── 1. Authenticate ──
  const syncSecret = process.env.O2D_SYNC_SECRET;
  if (!syncSecret) {
    return jsonError('O2D_SYNC_SECRET is not configured on the server', 500);
  }

  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || token !== syncSecret) {
    return jsonError('Unauthorized: invalid or missing sync token', 401);
  }

  // ── 2. Parse body ──
  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonError('Invalid JSON in request body', 400);
  }

  // ── 3. Sync ──
  try {
    const result = await syncQuotation(payload, 'QuotationSync');
    return NextResponse.json({ ok: true, ...result }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
