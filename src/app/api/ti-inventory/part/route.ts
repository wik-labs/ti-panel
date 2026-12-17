import { NextResponse } from 'next/server';
import { getAccessToken } from '@/lib/ti-oauth';

const BASE = process.env.NEXT_PUBLIC_TI_STORE_BASE ?? 'https://transact.ti.com';

/** Czy payload błędu TI oznacza "część nie znaleziona" (np. wpisano GPN zamiast OPN). */
function isNotFoundPayload(d: any): boolean {
  if (!d || typeof d !== 'object') return false;
  const arr =
    (Array.isArray(d.errors) && d.errors) ||
    (Array.isArray(d?.error?.errors) && d.error.errors) ||
    [];
  return arr.some(
    (e: any) =>
      (e?.errorCode === 'ERR-TICOM-INV-API-1002' || e?.type === 'ResourceNotFound') &&
      (e?.field === 'tiPartNumber' || e?.section === 'Path')
  );
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const pn = searchParams.get('pn');
    const ccy = searchParams.get('ccy') || 'USD';
    if (!pn) return NextResponse.json({ ok:false, error:'Missing pn' }, { status:400 });

    const token = await getAccessToken();
    const url = `${BASE}/v2/store/products/${encodeURIComponent(pn)}?currency=${ccy}`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      next: { revalidate: 300 },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('[TI][INVENTORY][ERR]', { status: res.status, url, data });
      // notFound: sygnał dla UI – wpisano GPN (lub nieistniejący OPN),
      // a nie błąd autoryzacji/spójności – UI ma przełączyć się na listę wariantów.
      const notFound = res.status === 404 || isNotFoundPayload(data);
      return NextResponse.json(
        { ok: false, notFound, error: 'TI inventory request failed' },
        { status: res.status }
      );
    }

    return NextResponse.json({ ok:true, data, meta:{ url } });
  } catch (e:any) {
    return NextResponse.json({ ok:false, error: 'Unknown error' }, { status:500 });
  }
}
