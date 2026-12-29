import { NextResponse } from 'next/server';
import { recalculateAllStockReservations } from '@/lib/orders/reservationService';

export const dynamic = 'force-dynamic';

function extractCronToken(req) {
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }

  const customHeader = req.headers.get('x-cron-secret') || '';
  if (customHeader) return customHeader.trim();

  const { searchParams } = new URL(req.url);
  return searchParams.get('token') || searchParams.get('cron_secret') || '';
}

async function handleCronRecheck(req) {
  const startTime = Date.now();
  try {
    const providedToken = extractCronToken(req);
    const configuredSecret = process.env.CRON_SECRET;

    // Strict fail-closed authorization check: CRON_SECRET must be configured and match provided token
    if (!configuredSecret || providedToken !== configuredSecret) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Invalid or missing cron secret token.' },
        { status: 401 }
      );
    }

    const result = await recalculateAllStockReservations({
      forceFresh: true,
      user: 'Automatic Inventory Reconciliation/System',
    });
    const durationMs = Date.now() - startTime;

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      durationMs,
      ...result,
    }, { status: 200 });
  } catch (err) {
    console.error('[API Cron Stock Recheck] Error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({ error: 'Use authorized POST for stock recalculation.' }, { status: 405, headers: { Allow: 'POST' } });
}

export async function POST(req) {
  return handleCronRecheck(req);
}
