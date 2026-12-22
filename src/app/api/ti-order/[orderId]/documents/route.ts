import { NextResponse } from 'next/server';
import { getAccessToken } from '@/lib/ti-oauth';
import { isTestMode } from '@/lib/order-mode';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function GET(req: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const orderId = (await params).orderId;
  const urlObj = new URL(req.url);
  // Mocki działają TYLKO poza produkcją (poprzednio klient mógł wymusić
  // ?mock=1 w prod i pominąć realne dane TI).
  const wantMock = urlObj.searchParams.get('mock') === '1';
  const useMocks =
    (wantMock || process.env.USE_TTI_MOCKS === 'true') &&
    process.env.NODE_ENV !== 'production';
  // Ochrona przed path traversal w mockach – orderId może trafić do ścieżki pliku.
  const safeId = typeof orderId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(orderId);

  if (useMocks && safeId) {
    try {
      const fp = path.join(process.cwd(), 'src', 'mocks', 'docs', `${orderId}.json`);
      const buf = await fs.readFile(fp, 'utf8');
      const json = JSON.parse(buf);
      return NextResponse.json({ ok: true, data: json, meta: { mock: true } });
    } catch {
      return NextResponse.json({ ok: true, data: { documents: [] }, meta: { mock: true } });
    }
  }

  try {
    const token = await getAccessToken();
    if (!token) return NextResponse.json({ ok: false, error: 'No TI access token' }, { status: 500 });

    // Domyślnie: baza store + /v2 (wcześniej brak TI_FIN_BASE dawał niejasny 500).
    const storeBase = (process.env.NEXT_PUBLIC_TI_STORE_BASE || 'https://transact.ti.com').replace(/\/+$/, '');
    const base = (process.env.TI_FIN_BASE || `${storeBase}/v2`).replace(/\/+$/, '');

    const isTest = isTestMode();
    const type = urlObj.searchParams.get('type') || '';
    // Spójny prefiks ze specyfikacją /store/orders/... (jak w pozostałych routach TI)
    const url = `${base}/store/orders/${encodeURIComponent(orderId)}/financial-documents${isTest ? '/test' : ''}${type ? `?type=${encodeURIComponent(type)}` : ''}`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store'
    });

    if (res.status >= 500 && safeId) {
      const fp = path.join(process.cwd(), 'src', 'mocks', 'docs', `${orderId}.json`);
      try {
        const json = JSON.parse(await fs.readFile(fp, 'utf8'));
        return NextResponse.json({ ok: true, data: json, meta: { mock: true, url } });
      } catch {}
    }

    const text = await res.text();
    let json: any = null; try { json = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) return NextResponse.json({ ok: false, status: res.status, error: json ?? text ?? 'Docs list failed', url }, { status: res.status });

    return NextResponse.json({ ok: true, data: json, meta: { url } });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message ?? 'Docs handler failed' }, { status: 500 });
  }
}
