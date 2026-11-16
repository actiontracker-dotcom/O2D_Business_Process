import { NextResponse } from 'next/server';
import { triggerEmailNotification, EMAIL_EVENTS } from '@/lib/email/emailService';
import { getMailConfig } from '@/lib/email/emailConfig';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  // Development environment protection
  if (process.env.NODE_ENV !== 'development') {
    return NextResponse.json(
      { success: false, error: 'Forbidden: Test email API is available only in development mode.' },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const event = (body.event || EMAIL_EVENTS.ORDER_WON).toUpperCase();

    if (!EMAIL_EVENTS[event]) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid event type "${event}". Valid events: ${Object.keys(EMAIL_EVENTS).join(', ')}`,
        },
        { status: 400 }
      );
    }

    const orderId = body.orderId || `TEST-ORD-${Date.now().toString().slice(-4)}`;
    const recordData = {
      customerName: body.customerName || 'Test Customer Pvt Ltd',
      orderNumber: body.orderNumber || 'PO-9999-TEST',
      orderDate: new Date().toISOString().slice(0, 10),
      totalOrderAmount: body.totalAmount || 15000,
      orderStatus: 'Testing',
      salesPersonEmail: body.salesPersonEmail || 'salesperson@example.com',
    };

    triggerEmailNotification({
      event,
      orderId,
      recordData,
      extraDetails: { user: 'Dev Test Runner', recordId: `REC-${Date.now()}` },
    });

    const config = getMailConfig();

    return NextResponse.json({
      success: true,
      message: `Test email notification triggered for event ${event}.`,
      details: {
        event,
        orderId,
        testModeActive: config.testMode,
        testRecipient: config.testRecipient,
        provider: config.provider,
        hasResendKey: Boolean(config.resendApiKey),
        hasSendgridKey: Boolean(config.sendgridApiKey),
        hasSmtpHost: Boolean(config.smtp.host),
      },
    }, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}

export async function GET(req) {
  return POST(req);
}
