import { NextResponse } from 'next/server';
import { processPendingEmailQueue } from '@/lib/email/emailQueue';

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

async function handleCronRequest(req) {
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

    const result = await processPendingEmailQueue({ cronSecret: providedToken });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    console.error('[API Cron Process Email Notifications] Error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}

export async function GET(req) {
  return handleCronRequest(req);
}

export async function POST(req) {
  return handleCronRequest(req);
}

