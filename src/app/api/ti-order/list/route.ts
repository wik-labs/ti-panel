// src/app/api/ti-order/list/route.ts
// Lista zamówień TI — proxy do GET /v2/store/orders
//
// Źródło: https://www.ti.com/developer-api/store-api/order-api/retrieve.html
// UWAGA: ten endpoint BRAKUJE w lokalnej specyfikacji specs/order-api-overview.yaml
// (starsza wersja specu). Zweryfikowane live 2026-12-18:
//  - GET /v2/store/orders            → 200, tablica zamówień (domyślnie ostatnie 30 dni)
//  - ?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD → zakres własny (zweryfikowane do 6 miesięcy wstecz)
//  - lista zawiera RÓWNIEŻ testowe zamówienia (isProductionOrder: false)
//
// Odpowiedź TI: tablica obiektów:
//   { orderNumber, orderDate ("YYYY-MM-DD HH:mm:ss.0"), currencyCode, orderEntry,
//     customerPurchaseOrderNumber, orderStatus, orderedBy, checkoutProfileId,
//     isProductionOrder, shippingAddress{...}, payment{type}, numberOfLineItems, ... }

import { NextResponse } from 'next/server';
import { getAccessToken } from '@/lib/ti-oauth';

const BASE = process.env.NEXT_PUBLIC_TI_STORE_BASE ?? 'https://transact.ti.com';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Prosty backoff (spójny z pozostałymi trasami)
async function withRetry<T>(fn: () => Promise<T>, tries = 2, baseMs = 250): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) {
        await new Promise(r => setTimeout(r, baseMs * (2 ** i)));
      }
    }
  }
  throw lastErr;
}

// Defensywna data do sortowania (TI zwraca "2026-12-18 00:00:00.0")
function dateKey(o: any): number {
  const raw = String(o?.orderDate ?? '');
  const t = Date.parse(raw.replace(' ', 'T'));
  return Number.isNaN(t) ? 0 : t;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const startDate = (url.searchParams.get('startDate') ?? '').trim();
  const endDate = (url.searchParams.get('endDate') ?? '').trim();

  if ((startDate && !DATE_RE.test(startDate)) || (endDate && !DATE_RE.test(endDate))) {
    return NextResponse.json(
      { ok: false, error: 'startDate/endDate must be YYYY-MM-DD' },
      { status: 400 }
    );
  }

  let target = `${BASE}/v2/store/orders`;
  if (startDate || endDate) {
    const q = new URLSearchParams();
    if (startDate) q.set('startDate', startDate);
    if (endDate) q.set('endDate', endDate);
    target += `?${q.toString()}`;
  }

  try {
    const token = await getAccessToken();
    const res = await withRetry(() => fetch(target, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    }));

    const text = await res.text();
    if (!res.ok) {
      let body: unknown = null;
      try { body = text ? JSON.parse(text) : null; } catch { body = text.slice(0, 500); }
      console.error('[TI][ORDER-LIST][ERR]', { status: res.status, upstream: body });

      // Przepuszczamy tylko krótki, bezpieczny powód TI (errors[0].reason/message),
      // np. „Start date can not be after end date for date range.” — NIGDY pełnego body.
      let detail: string | undefined;
      const first = (body as any)?.errors?.[0] ?? (body as any)?.error;
      if (first && typeof first === 'object') {
        const d = String(first.reason ?? first.message ?? '').trim();
        if (d) detail = d.slice(0, 200);
      }

      // status ≥500 → 502 (nasz proxy się nie powiódł)
      const out = res.status >= 500 ? 502 : res.status;
      return NextResponse.json(
        { ok: false, status: res.status, error: 'TI order list failed', detail },
        { status: out }
      );
    }

    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : []; } catch { parsed = []; }

    // TI zwraca tablicę (zweryfikowane); defensywnie akceptujemy też { orders: [...] }
    const orders: any[] = Array.isArray(parsed)
      ? parsed
      : (parsed as any)?.orders && Array.isArray((parsed as any).orders)
        ? (parsed as any).orders
        : [];

    // Sortowanie malejąco po dacie (TI zwraca malejąco; defensywnie porządkujemy)
    orders.sort((a, b) => dateKey(b) - dateKey(a));

    return NextResponse.json({ ok: true, data: orders, count: orders.length });
  } catch (e: any) {
    console.error('[TI][ORDER-LIST][ERR]', { message: e?.message });
    return NextResponse.json(
      { ok: false, status: 500, error: 'TI order list failed' },
      { status: 500 }
    );
  }
}
