import { NextResponse, NextRequest } from 'next/server';
import { verifySession } from '@/lib/session';

const PUBLIC_PATHS = ['/login', '/api/auth/login'];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (PUBLIC_PATHS.some(p => pathname.startsWith(p))) return NextResponse.next();

  // FAIL CLOSED: bez sekretu sesji nikt nie powinien mieć dostępu
  // (pusty klucz HMAC pozwalałby podrobić poprawny token).
  const secret = process.env.APP_SESSION_SECRET;
  if (!secret) {
    return new NextResponse(JSON.stringify({ ok: false, error: 'Server misconfigured' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const token = req.cookies.get('session')?.value;
  const payload = await verifySession(token, secret);

  if (pathname.startsWith('/api')) {
    if (!payload) {
      return new NextResponse(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return NextResponse.next();
  }

  if (!payload) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
