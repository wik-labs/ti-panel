import { NextResponse } from 'next/server';
import { getAccessToken } from '@/lib/ti-oauth';
import { getOrderMode } from '@/lib/order-mode';

const BASE = process.env.NEXT_PUBLIC_TI_STORE_BASE ?? 'https://transact.ti.com';

// Konfiguracja: domyślny tryb z env (ale i tak auto-wykryjemy po numerze)
const ENV_MODE = getOrderMode() as 'test' | 'live';

// Prosty backoff (nie jest obowiązkowy, ale pomaga przy flarach sieciowych)
async function withRetry<T>(fn: () => Promise<T>, tries = 2, baseMs = 250): Promise<T> {
  let lastErr: any;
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

export async function GET(_req: Request, ctx: { params: Promise<{ orderId: string }> }) {
  const orderId = (await ctx.params).orderId;
  if (!orderId) {
    return NextResponse.json({ ok: false, error: 'Missing orderId' }, { status: 400 });
  }

  // Kolejność prób: najpierw tryb z env (domyślnie 'test'), ale jeśli 404 – spróbuj drugi.
  // (uprzednio `looksTest` nie zmieniało kolejności – gałęzie były identyczne, więc go usunęto)
  const preferred: Array<'test' | 'live'> = ENV_MODE === 'test'
    ? ['test', 'live']
    : ['live', 'test'];

  const attempted: Array<{ url: string; status?: number }> = [];

  try {
    const token = await getAccessToken();

    // Funkcja pobierająca z danego trybu i normalizująca wynik do result.orderInfo
    const tryFetch = async (mode: 'test' | 'live') => {
      const url = `${BASE}/v2/store/orders/${encodeURIComponent(orderId)}${mode === 'test' ? '/test' : ''}`;
      const res = await withRetry(() => fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      }));

      const text = await res.text();
      const json = text ? JSON.parse(text) : null;

      attempted.push({ url, status: res.status });

      if (!res.ok) {
        // Zwróć błąd wyżej – obsłużymy po pętli
        const errBody = json?.errors ?? json?.error ?? json ?? `HTTP ${res.status}`;
        const e = new Error('TI retrieve failed') as any;
        e.__ti = { status: res.status, json: errBody };
        throw e;
      }

      const orderInfo = json?.orderInfo ?? json;
      return { ok: true, result: { orderInfo } };
    };

    // 3) Spróbuj w preferowanej kolejności; jeśli 404 – leć dalej
    let lastError: any = null;
    for (const mode of preferred) {
      try {
        const out = await tryFetch(mode);
        return NextResponse.json(out, { status: 200 });
      } catch (e: any) {
        lastError = e;
        const st = e?.__ti?.status;
        // Jeśli 404 – próbujemy drugi wariant; inne kody przerywają
        if (st !== 404) break;
      }
    }

    // 4) Tutaj już nic nie wyszło – diagnostyka na serwerze, ogólny błąd dla klienta
    const status = lastError?.__ti?.status ?? 500;
    console.error('[TI][ORDER][ERR]', { status, orderId, upstream: lastError?.__ti?.json, attempted });
    return NextResponse.json(
      { ok: false, status, error: 'TI order retrieval failed' },
      { status }
    );
  } catch (e: any) {
    console.error('[TI][ORDER][ERR]', { orderId, message: e?.message, attempted });
    return NextResponse.json(
      { ok: false, status: 500, error: 'TI order retrieval failed' },
      { status: 500 }
    );
  }
}
