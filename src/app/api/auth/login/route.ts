import { NextResponse } from 'next/server';
import { createSession } from '@/lib/session';
import crypto from 'crypto';

// ── Prosty in-memory rate limit (per-IP) – chroni przed brute force ──
const RATE_LIMIT = { max: 10, windowMs: 15 * 60 * 1000 };
const attempts = new Map<string, { count: number; resetAt: number }>();

function clientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  const ip = (xff ? xff.split(',')[0] : null)?.trim();
  return ip || 'unknown';
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || now >= entry.resetAt) {
    attempts.set(ip, { count: 1, resetAt: now + RATE_LIMIT.windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT.max;
}

export async function POST(req: Request) {
  // FAIL CLOSED: bez skonfigurowanych poświadczeń/klucza endpoint NIE działa
  // (poprzednio puste wartości = logowanie pustymi danymi + tokeny podpisane pustym kluczem).
  const U = process.env.APP_USERNAME ?? '';
  const P = process.env.APP_PASSWORD ?? '';
  const S = process.env.APP_SESSION_SECRET ?? '';
  if (!U || !P || !S) {
    return NextResponse.json({ ok: false, error: 'Server misconfigured' }, { status: 503 });
  }

  const ip = clientIp(req);
  if (isRateLimited(ip)) {
    return NextResponse.json(
      { ok: false, error: 'Too many login attempts, try again later' },
      { status: 429 },
    );
  }

  const { username, password } = await req.json().catch(() => ({}));
  const TTL = parseInt(process.env.APP_SESSION_TTL_HOURS ?? '8', 10);
  const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';

  const okUser = timingSafeEq(username ?? '', U);
  const okPass = timingSafeEq(password ?? '', P);
  if (!okUser || !okPass) {
    return NextResponse.json({ ok: false, error: 'Invalid credentials' }, { status: 401 });
  }

  attempts.delete(ip); // sukces – reset licznika

  const token = await createSession(username, TTL, S);
  const res = NextResponse.json({ ok: true });

  res.cookies.set('session', token, {
    httpOnly: true,
    secure: isProd,       // ⬅️ tylko prod/https
    sameSite: 'lax',
    path: '/',
    maxAge: TTL * 3600,
  });

  return res;
}

function timingSafeEq(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
