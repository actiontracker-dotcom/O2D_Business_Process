import { NextResponse } from 'next/server';

// Pages that require an authenticated admin session. We only redirect at the
// page level here for a better UX (immediate redirect to /login); the actual
// authorization boundary is enforced again inside each API route handler via
// requireAdmin() in src/lib/apiHelpers.js, since middleware cannot safely
// verify a JWT with some Edge runtimes' crypto restrictions in all setups and
// must not be the sole line of defense.
const ADMIN_PAGE_PREFIXES = ['/admin'];
const SESSION_COOKIE_NAME = 'inventory_session';

export function middleware(request) {
  const { pathname } = request.nextUrl;
  const requiresAdmin = ADMIN_PAGE_PREFIXES.some((p) => pathname.startsWith(p));

  if (requiresAdmin) {
    const hasCookie = request.cookies.has(SESSION_COOKIE_NAME);
    if (!hasCookie) {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('redirect', pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/admin/:path*'],
};
