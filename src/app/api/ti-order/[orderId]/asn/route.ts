import { NextResponse } from 'next/server';
import { getAccessToken } from '@/lib/ti-oauth';
import { isTestMode } from '@/lib/order-mode';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function GET(req: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const orderId = (await params).orderId;
  const urlObj = new URL(req.url);
  // Mocki tylko poza produkcją (poprzednio ?mock=1 działał wszędzie).
  const wantMock = urlObj.searchParams.get('mock') === '1';
  const useMocks =
    (wantMock || process.env.USE_TTI_MOCKS === 'true') &&
    process.env.NODE_ENV !== 'production';
  // Ochrona przed path traversal w mockach – orderId może trafić do ścieżki pliku.
  const safeId = typeof orderId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(orderId);

  // DEMO / MOCK
  if (useMocks && safeId) {
    try {
      const fp = path.join(process.cwd(), 'src', 'mocks', 'asn', `${orderId}.json`);
      const buf = await fs.readFile(fp, 'utf8');
      const json = JSON.parse(buf);
      return NextResponse.json({ ok: true, data: json, meta: { mock: true } });
    } catch {
      return NextResponse.json({ ok: false, error: `Mock ASN not found for ${orderId}` }, { status: 404 });
    }
  }

  try {
    const token = await getAccessToken();
    if (!token) return NextResponse.json({ ok: false, error: 'No TI access token' }, { status: 500 });

    const base = (process.env.TI_ASN_BASE || '').replace(/\/+$/, '');
    if (!base) return NextResponse.json({ ok: false, error: 'Missing TI_ASN_BASE' }, { status: 500 });

    const isTest = isTestMode();
    // Ścieżka zgodna ze specyfikacją (specs/asn-retrieve-api.yaml):
    // /store/orders/{orderNumber}/advanced-shipment-notices[/test]
    const url = `${base}/store/orders/${encodeURIComponent(orderId)}/advanced-shipment-notices${isTest ? '/test' : ''}`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store'
    });

    // Fallback do mocka przy 5xx (tylko dla bezpiecznego orderId)
    if (res.status >= 500 && safeId) {
      const fp = path.join(process.cwd(), 'src', 'mocks', 'asn', `${orderId}.json`);
      try {
        const json = JSON.parse(await fs.readFile(fp, 'utf8'));
        return NextResponse.json({ ok: true, data: json, meta: { mock: true, url } });
      } catch {}
    }

    const text = await res.text();
    let json: any = null; try { json = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) return NextResponse.json({ ok: false, status: res.status, error: json ?? text ?? 'ASN failed', url }, { status: res.status });

    return NextResponse.json({ ok: true, data: json, meta: { url } });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message ?? 'ASN handler failed' }, { status: 500 });
  }
}
