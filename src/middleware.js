import { NextResponse } from 'next/server';

const SESSION_COOKIE_NAME = 'inventory_session';

// Must stay identical to src/lib/auth.js so both sides accept the same token.
// (middleware runs in the Edge runtime, so jsonwebtoken cannot be used here.)
const SECRET = process.env.AUTH_SECRET || 'dev-secret-change-me';

// Paths that do NOT require authentication.
// NOTE: /api/sync/quotations performs its own Bearer O2D_SYNC_SECRET check,
// so it must be reachable without an inventory_session cookie.
const PUBLIC_PATHS = [
  '/login',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/session',
  '/api/sync/quotations',
];

// Static assets and Next.js internals are excluded via the matcher config

function base64UrlToBytes(value) {
  let b64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const remainder = b64.length % 4;
  if (remainder === 1) return null; // not a valid base64url length
  if (remainder > 0) b64 += '='.repeat(4 - remainder);
  const binary = atob(b64); // throws on malformed input
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Edge-runtime HS256 JWT verification (structure + signature + exp).
 * Returns the decoded payload, or null when the token must be treated as
 * "no session" (missing, empty, malformed, forged or expired).
 */
async function verifySessionToken(token) {
  try {
    if (!token) return null;

    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerPart, payloadPart, signaturePart] = parts;
    if (!headerPart || !payloadPart || !signaturePart) return null;

    const headerBytes = base64UrlToBytes(headerPart);
    if (!headerBytes) return null;
    const header = JSON.parse(new TextDecoder().decode(headerBytes));
    if (!header || header.alg !== 'HS256') return null;

    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signature = await crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    );
    if (!constantTimeEqual(bytesToBase64Url(new Uint8Array(signature)), signaturePart)) {
      return null;
    }

    const payloadBytes = base64UrlToBytes(payloadPart);
    if (!payloadBytes) return null;
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));

    const nowSeconds = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) return null;

    return payload;
  } catch {
    return null;
  }
}

export async function middleware(request) {
  const { pathname } = request.nextUrl;

  // Allow public paths
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'))) {
    return NextResponse.next();
  }

  // Full JWT verification (signature + exp). An invalid token is treated
  // exactly like a missing session cookie.
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(token);

  if (!session) {
    // For API routes, return 401 JSON instead of redirect
    if (pathname.startsWith('/api/')) {
      const res = NextResponse.json(
        { error: 'Authentication required.' },
        { status: 401 }
      );
      res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      return res;
    }

    // For page routes, redirect to login with return URL
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('redirect', pathname);
    const res = NextResponse.redirect(loginUrl);
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    return res;
  }

  const response = NextResponse.next();
  response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  response.headers.set('Pragma', 'no-cache');
  response.headers.set('Expires', '0');
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico (favicon)
     * - any file with an extension (images, fonts, etc.)
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
