import { NextResponse } from 'next/server';
import { getAccessToken } from '@/lib/ti-oauth';

const BASE = (process.env.NEXT_PUBLIC_TI_STORE_BASE ?? 'https://transact.ti.com').replace(/\/+$/, '');

// Domyślny region: Polska (profil rozliczeniowy wysyła do Warszawy).
// Można nadpisać env TI_REGION_CODE (np. 'US').
const DEFAULT_REGION = (process.env.TI_REGION_CODE ?? 'PL').toString().toUpperCase();

// Zwraca wycenę kosztu dostawy (liczba, nie string TI) z podziałem na poziomy.
// GET /api/ti-order/delivery-cost?quantity=100&ccy=USD&region=PL
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const ccy = (searchParams.get('ccy') ?? 'USD').toString().toUpperCase();
    const region = (searchParams.get('region') ?? DEFAULT_REGION).toString().toUpperCase();

    // quantity: liczba całkowita > 0 (TI zwraca niejasny 500 dla niepoprawnej wartości)
    const qtyRaw = searchParams.get('quantity');
    if (qtyRaw == null) {
      return NextResponse.json({ ok: false, error: 'Missing quantity' }, { status: 400 });
    }
    const quantity = Number(qtyRaw);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return NextResponse.json({ ok: false, error: 'quantity must be a number > 0' }, { status: 400 });
    }

    const url =
      `${BASE}/v2/store/orders/deliveryCost` +
      `?regionCode=${encodeURIComponent(region)}` +
      `&currencyCode=${encodeURIComponent(ccy)}` +
      `&quantity=${encodeURIComponent(quantity)}`;

    const token = await getAccessToken();
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      next: { revalidate: 300 },
    });

    // Nie rozgłaszamy treści odpowiedzi TI (mogą zawierać dane) – tylko status.
    if (!res.ok) {
      const snippet = (await res.text().catch(() => ''))?.slice(0, 400);
      console.error('[TI][DELIVERY-COST][ERR]', { status: res.status, url, snippet });
      return NextResponse.json(
        { ok: false, status: res.status, error: 'TI delivery cost quote failed' },
        { status: 502 },
      );
    }

    const data = await res.json().catch(() => null);

    // TI zwraca TABLICĘ: [{ shippingServiceLevel, shippingRate: "$12.00", countryISO, currencyISO }]
    // (w spec jest pojedynczy obiekt, ale live zwraca tablicę). Obsłużmy oba.
    const raw = Array.isArray(data) ? data : data?.DeliveryCost ? [data.DeliveryCost] : [data];
    const levels = (raw ?? [])
      .map((row: any) => {
        const rate = row?.shippingRate;
        const num = typeof rate === 'number'
          ? rate
          : Number(String(rate ?? '').replace(/[^0-9.\-]/g, ''));
        return {
          level: String(row?.shippingServiceLevel ?? ''),
          rate: Number.isFinite(num) ? num : undefined,
          country: row?.countryISO ?? region,
          currency: row?.currencyISO ?? ccy,
        };
      })
      .filter((l: any) => l.rate != null)
      .sort((a: any, b: any) => (a.rate ?? 0) - (b.rate ?? 0));

    if (levels.length === 0) {
      return NextResponse.json(
        { ok: false, status: 200, error: 'No delivery cost levels returned' },
        { status: 502 },
      );
    }

    // Najszybszy (najniższy) poziom = "economy"; używamy jako wartości bazowej.
    return NextResponse.json({
      ok: true,
      data: { levels, region, currency: ccy, quantity },
    });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: 'Unknown error' }, { status: 500 });
  }
}
