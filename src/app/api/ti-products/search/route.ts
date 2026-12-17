// src/app/api/ti-products/search/route.ts
import { NextResponse } from 'next/server';
import { getAccessToken } from '@/lib/ti-oauth';

// wymuś Node (nie Edge), żeby działał fetch+Bearer
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * GET /api/ti-products/search?gpn=SN74HC00&page=1&size=50&ccy=USD
 * Zwraca warianty (OPN) dla GenericProductIdentifier (GPN) wraz z pełnymi danymi:
 * ceną (price breaks), dostępnością (quantity), MOQ, SPQ, customReel.
 *
 * Źródło: TI Store v2 – /v2/store/products?gpn=... (zwraca pełne obiekty Product,
 * w przeciwieństwie do v1 katalogu, który nie ma ceny/dostępności/customReel).
 * - UI używa paginacji 1-based
 * - TI wymaga 0-based: ?page=0&size=50
 */
const STORE_BASE = (process.env.NEXT_PUBLIC_TI_STORE_BASE ?? 'https://transact.ti.com').replace(/\/+$/, '');

const asNumber = (v: unknown): number | undefined =>
  typeof v === 'number' && isFinite(v) ? v : undefined;
const asBool = (v: unknown): boolean | undefined =>
  typeof v === 'boolean' ? v : undefined;

export async function GET(req: Request) {
  const urlIn = new URL(req.url);
  const gpn = (urlIn.searchParams.get('gpn') || '').trim();

  if (!gpn) {
    return NextResponse.json(
      { ok: false, status: 400, error: 'Query param "gpn" is required' },
      { status: 400 },
    );
  }

  const ccy = (urlIn.searchParams.get('ccy') || 'USD').trim().toUpperCase();

  // UI -> 1-based; TI -> 0-based
  const rawPage = Number(urlIn.searchParams.get('page') || '1');
  const sizeIn = Number(urlIn.searchParams.get('size') || '50');

  const page = Math.max(0, isFinite(rawPage) ? Math.floor(rawPage) - 1 : 0);
  const size = Math.min(100, Math.max(1, isFinite(sizeIn) ? Math.floor(sizeIn) : 50));

  const outUrl =
    `${STORE_BASE}/v2/store/products` +
    `?gpn=${encodeURIComponent(gpn)}` +
    `&currency=${encodeURIComponent(ccy)}` +
    `&page=${page}&size=${size}`;

  let token: string | null = null;
  try {
    token = await getAccessToken();
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, status: 401, error: 'Could not obtain TI access token' },
      { status: 401 },
    );
  }

  try {
    const res = await fetch(outUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      // nie keszuj w Next
      cache: 'no-store',
    });

    const status = res.status;
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // leave body as text
    }

    if (!res.ok) {
      console.error('[TI][SEARCH][ERR]', { status, outUrl, body });
      return NextResponse.json(
        {
          ok: false,
          status,
          error: 'TI search failed',
        },
        { status },
      );
    }

    // Spec Store v2: content / number / size / totalPages / totalElements
    const content: any[] = Array.isArray(body?.content)
      ? body.content
      : Array.isArray(body?.Content)
        ? body.Content
        : [];

    const items = content
      .map((it) => {
        const opn = it?.tiPartNumber ?? it?.TiPartNumber ?? it?.Identifier ?? null;
        if (!opn) return null;

        return {
          tiPartNumber: String(opn),
          description: it?.description ?? it?.Description ?? undefined,
          genericPartNumber: it?.genericPartNumber ?? gpn,
          quantity: asNumber(it?.quantity ?? it?.Quantity),
          minimumOrderQuantity: asNumber(it?.minimumOrderQuantity ?? it?.MinOrderQuantity),
          standardPackQuantity: asNumber(it?.standardPackQuantity ?? it?.StandardPackQty),
          customReel: asBool(it?.customReel ?? it?.CustomReel),
          pricing: it?.pricing ?? it?.Pricing ?? undefined,
          lifeCycle: it?.lifeCycle ?? it?.LifeCycleStatus ?? undefined,
        };
      })
      .filter(Boolean);

    return NextResponse.json({
      ok: true,
      data: {
        gpn,
        ccy,
        items,
        page: (body?.number ?? body?.Number ?? page) + 1, // oddaj 1-based do UI
        size: body?.size ?? body?.Size ?? size,
        totalPages: body?.totalPages ?? body?.TotalPages ?? undefined,
        total: body?.totalElements ?? body?.TotalElements ?? undefined,
      },
    });
  } catch (e: any) {
    console.error('[TI][SEARCH][ERR]', { message: e?.message, gpn });
    return NextResponse.json(
      {
        ok: false,
        status: 500,
        error: 'TI search failed',
      },
      { status: 500 },
    );
  }
}
