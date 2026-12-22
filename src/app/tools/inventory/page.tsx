'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addToCart } from '@/lib/cart';
import QtyInput from '@/components/QtyInput';

/** ===== Typy minimalne pod to UI ===== */
type PriceBreak = { priceBreakQuantity: number; price: number };
type PricingRow = { currency: string; priceBreaks: PriceBreak[] };
type Product = {
  tiPartNumber: string;
  genericPartNumber?: string;
  buyNowUrl?: string;
  quantity?: number;
  pricing?: PricingRow[];
  futureInventory?: Array<{ forecastDate?: string; forecastQuantity?: number }>;
  description?: string;
  minimumOrderQuantity?: number;
  standardPackQuantity?: number;
  exportControlClassificationNumber?: string; // ECCN
  htsCode?: string;
  pinCount?: number;
  packageType?: string;
  packageCarrier?: string; // CUT TAPE / REEL / TUBE itp.
  customReel?: boolean;
  lifeCycle?: string; // ACTIVE, NRND, itp.
};

type VariantBrief = {
  tiPartNumber: string;
  genericPartNumber?: string;
  description?: string;
  quantity?: number; // dostępność
  minimumOrderQuantity?: number; // MOQ
  standardPackQuantity?: number; // SPQ
  customReel?: boolean;
  pricing?: PricingRow[];
};

/** ====== Pomocnicze ====== */
function fmt(n?: number, ccy = 'USD') {
  if (typeof n !== 'number') return '—';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: ccy,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return n.toFixed(2) + ' ' + ccy;
  }
}

function pickUnitPrice(pricing: PricingRow[] | undefined, qty: number, ccy: string) {
  if (!pricing || !pricing.length) return undefined;
  const row = pricing.find((p) => p.currency === ccy) ?? pricing[0];
  if (!row) return undefined;
  const sorted = [...row.priceBreaks].sort((a, b) => a.priceBreakQuantity - b.priceBreakQuantity);
  let price = sorted[0]?.price;
  for (const b of sorted) {
    if (qty >= b.priceBreakQuantity) price = b.price;
    else break;
  }
  return price;
}

/** Cena wyświetlana w liście wariantów: za 1 szt. przy progu 1000 szt.;
    gdy próg 1000 nie istnieje — najwyższy dostępny próg poniżej 1000. */
function pickVariantDisplayPrice(pricing: PricingRow[] | undefined, ccy: string): number | undefined {
  if (!pricing || !pricing.length) return undefined;
  const row = pricing.find((p) => p.currency === ccy) ?? pricing[0];
  if (!row?.priceBreaks?.length) return undefined;
  const sorted = [...row.priceBreaks].sort((a, b) => a.priceBreakQuantity - b.priceBreakQuantity);
  const at1000 = sorted.find((b) => b.priceBreakQuantity === 1000);
  if (at1000) return at1000.price;
  const below = sorted.filter((b) => b.priceBreakQuantity < 1000);
  return below.length ? below[below.length - 1].price : undefined;
}

function isGpnNotFoundErrorPayload(payload: any): boolean {
  const arr =
    (Array.isArray(payload?.errors) && payload.errors) ||
    (Array.isArray(payload?.error?.errors) && payload.error.errors) ||
    (Array.isArray(payload?.error) && payload.error) ||
    [];
  return arr.some(
    (e: any) =>
      (e?.errorCode === 'ERR-TICOM-INV-API-1002' || e?.type === 'ResourceNotFound') &&
      (e?.field === 'tiPartNumber' || e?.section === 'Path')
  );
}

/** Małe ikonki */
const InfoIcon = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="16" x2="12" y2="12" />
    <line x1="12" y1="8" x2="12.01" y2="8" />
  </svg>
);
const WarnIcon = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);
const CheckIcon = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
    <polyline points="22 4 12 14.01 9 11.01" />
  </svg>
);

function SpecField({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div className="panel">
      <div className="label" style={{ marginBottom: 5 }}>{label}</div>
      <div style={{ fontSize: 14.5, fontWeight: 540, color: 'var(--text-1)' }}>{value ?? '—'}</div>
    </div>
  );
}

/** ===== Komponent strony ===== */
export default function InventoryPage() {
  /** UI state */
  const [pn, setPn] = useState('Numer części TI (np. SN74HC00N)'); // placeholder startowy
  const [ccy, setCcy] = useState('USD');

  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [data, setData] = useState<Product | null>(null);

  const [addQty, setAddQty] = useState(1);

  // info banner
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // variants (PI v1)
  const variantsRef = useRef<HTMLDivElement | null>(null);
  const scrollAfterVariants = useRef(false);
  const [variants, setVariants] = useState<VariantBrief[]>([]);
  const [variantsLoading, setVariantsLoading] = useState(false);
  const [variantsErr, setVariantsErr] = useState<string | null>(null);

  // wyliczenie quick calc
  const unitPrice = useMemo(() => pickUnitPrice(data?.pricing, addQty, ccy), [data?.pricing, addQty, ccy]);

  /** Po kliknięciu badge'a GPN przewiń do listy wariantów, gdy się pojawi */
  useEffect(() => {
    if (scrollAfterVariants.current && variantsRef.current) {
      variantsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      scrollAfterVariants.current = false;
    }
  }, [variantsLoading, variants.length, variantsErr]);

  function loadAndScrollVariants(gpn: string) {
    scrollAfterVariants.current = true;
    loadVariantsByGpn(gpn);
  }

  /** ===== Zmiana waluty: odśwież ceny produktu i wariantów w nowej walucie ===== */
  const prevCcy = useRef(ccy);
  useEffect(() => {
    const prev = prevCcy.current;
    prevCcy.current = ccy;
    if (prev === ccy) return;

    // lista wariantów (może trafić w cache, jeśli ta waluta była już wczytana)
    const gpnList = (data?.genericPartNumber || variants[0]?.genericPartNumber || pn || '').trim();
    if ((variants.length > 0 || variantsLoading) && gpnList) {
      loadVariantsByGpn(gpnList);
    }

    // pełne dane produktu
    const targetPn = (data?.tiPartNumber || pn || '').trim();
    if (data && targetPn) {
      refreshPartForCcy(targetPn, ccy);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ccy]);

  /** Odświeża tylko dane produktu w wybranej walucie (bez czyszczenia listy wariantów). */
  async function refreshPartForCcy(input: string, ccyNew: string) {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(
        `/api/ti-inventory/part?pn=${encodeURIComponent(input)}&ccy=${encodeURIComponent(ccyNew)}`
      );
      const text = await res.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {}
      if (!res.ok || !json?.ok) {
        throw new Error(typeof json?.error === 'string' ? json.error : `HTTP ${res.status}`);
      }
      const prod = json.data as Product;
      setData(prod);
      try {
        localStorage.setItem('ti-last-inventory', JSON.stringify({ pn: input, ccy: ccyNew, data: prod }));
      } catch {}
    } catch (e: any) {
      setErr(e?.message ?? 'Request failed');
    } finally {
      setLoading(false);
    }
  }

  const totalPrice = useMemo(() => (unitPrice ? unitPrice * addQty : undefined), [unitPrice, addQty]);

  /** Odczytaj ?pn= (np. z wyszukiwarki GPN) albo ostatni wynik z localStorage przy starcie */
  useEffect(() => {
    try {
      // 1) parametr zapytania ma priorytet (deep link: /tools/inventory?pn=...)
      const qp = new URLSearchParams(window.location.search).get('pn');
      if (qp && qp.trim()) {
        setPn(qp.trim());
        fetchPart(undefined, qp.trim());
        return;
      }
      // 2) w przeciwnym razie odtwórz ostatni wynik
      const raw = localStorage.getItem('ti-last-inventory');
      if (raw) {
        const last = JSON.parse(raw);
        if (last?.pn) setPn(last.pn);
        if (last?.ccy) {
          // dane były pobrane w tej walucie – nie wywołuj automatycznego refetchu
          prevCcy.current = last.ccy;
          setCcy(last.ccy);
        }
        if (last?.data) setData(last.data);
      }
    } catch {}
  }, []);

  /** ===== Load variants by GPN (Store v2) – z sessionStorage cache ===== */
  // 30 minut TTL dla cache PI
  const PI_CACHE_TTL_MS = 30 * 60 * 1000;

  const variantsCacheKey = (gpn: string, ccy: string) =>
    `pi-gpn-v3:${gpn.toUpperCase()}:${ccy.toUpperCase()}`;

  async function loadVariantsByGpn(gpn: string, force = false) {
    const key = variantsCacheKey(gpn, ccy);
    setVariantsErr(null);

    // czyść listę na start, aby UI nie pokazywał starych danych
    setVariants([]);

    // 1) PRÓBA ODCZYTU Z CACHE (tylko jeśli NIE wymuszono)
    if (!force) {
      try {
        const raw = sessionStorage.getItem(key);
        if (raw) {
          const cached = JSON.parse(raw);
          const age = Date.now() - (cached.at ?? 0);
          const list = Array.isArray(cached.data) ? cached.data : [];
          // używamy cache tylko jeśli są jakieś pozycje i nie jest przeterminowany
          if (list.length > 0 && age < PI_CACHE_TTL_MS) {
            setVariants(list);
            setInfoMsg(`Warianty (OPN) dla „${gpn}” z pamięci: ${list.length} pozycji (cache < 30 min).`);
            return;
          }
        }
      } catch { /* ignore */ }
    }

    // 2) FRESH FETCH
    setVariantsLoading(true);
    try {
      const r = await fetch(`/api/ti-products/search?gpn=${encodeURIComponent(gpn)}&page=1&size=50&ccy=${encodeURIComponent(ccy)}`, { cache: 'no-store' });
      const j = await r.json();

      if (!r.ok || !j?.ok) {
        const msg =
          j?.error ? (typeof j.error === 'string' ? j.error : JSON.stringify(j.error)) : `PI search failed (${r.status})`;
        setVariantsErr(msg);
        return;
      }

      const list = Array.isArray(j?.data?.items) ? j.data.items : [];
      setVariants(list);
      setInfoMsg(`Warianty (OPN) dla „${gpn}”: ${list.length} pozycji.`);

      // zapisuj do cache tylko kiedy MAMY wyniki
      if (list.length > 0) {
        try {
          sessionStorage.setItem(key, JSON.stringify({ data: list, at: Date.now() }));
        } catch { /* ignore */ }
      } else {
        // jeśli pusto, wyczyść ewentualną starą zawartość
        sessionStorage.removeItem(key);
      }
    } catch (e: any) {
      setVariantsErr(e?.message ?? 'PI search failed');
    } finally {
      setVariantsLoading(false);
    }
  }

  /** ===== Fetch OPN lub fallback GPN ===== */
  async function fetchPart(e?: React.FormEvent, pnOverride?: string) {
    e?.preventDefault();
    const input = (pnOverride ?? pn).trim();
    if (!input) return;

    setLoading(true);
    setErr(null);
    setInfoMsg(null);
    setData(null);
    setVariants([]);
    setVariantsErr(null);

    try {
      const res = await fetch(`/api/ti-inventory/part?pn=${encodeURIComponent(input)}&ccy=${ccy}`);
      const text = await res.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {}

      if (!res.ok || !json?.ok) {
        const payload = json?.error ?? json ?? {};
        if (json?.notFound === true || isGpnNotFoundErrorPayload(payload)) {
          // użytkownik wpisał GPN – przełącz na listę wariantów i WYMUSZ świeży fetch
          // oraz usuń ewentualny stary cache
          try { sessionStorage.removeItem(variantsCacheKey(input, ccy)); } catch {}
          await loadVariantsByGpn(input, true);
          setInfoMsg(`Wpisano GPN („${input}”). Poniżej warianty (OPN) – kliknij w wiersz, aby pobrać ceny i dostępność.`);
          return;
        }

        throw new Error(
          json?.error ? (typeof json.error === 'string' ? json.error : JSON.stringify(json.error)) : text || `HTTP ${res.status}`
        );
      }

      // OPN – powodzenie
      const prod = json.data as Product;
      setData(prod);
      setAddQty(1);

      try {
        localStorage.setItem('ti-last-inventory', JSON.stringify({ pn: input, ccy, data: prod }));
      } catch {}
    } catch (e: any) {
      setErr(e?.message ?? 'Request failed');
    } finally {
      setLoading(false);
    }
  }

  /** ===== Reset wyszukiwarki ===== */
  function resetSearch() {
    setPn('');
    setData(null);
    setErr(null);
    setInfoMsg(null);
    setVariants([]);
    setVariantsErr(null);
  }

  /** ====== Link do programu próbek TI (strona produktu, tabela Ordering & Quality) ====== */
  const sampleUrl = data
    ? `https://www.ti.com/product/${encodeURIComponent((data.genericPartNumber || data.tiPartNumber).trim())}#order-quality`
    : null;

  /** ====== JSX ====== */
  return (
    <div>
      {/* Header */}
      <div className="row spread wrap" style={{ marginBottom: 20, gap: 12 }}>
        <div>
          <h1 className="h1" style={{ marginBottom: 4 }}>Dostępność i ceny</h1>
          <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
            Sprawdź numer części TI (OPN) lub numer ogólny (GPN), aby zobaczyć dostępność i progi cenowe.
          </p>
        </div>
        <button className="btn btn-sm" onClick={resetSearch} title="Wyczyść wyszukiwanie">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
          </svg>
          Wyczyść
        </button>
      </div>

      {/* Search bar */}
      <form
        onSubmit={fetchPart}
        className="card card-tight"
        style={{
          display: 'flex',
          gap: 10,
          marginBottom: 18,
          flexWrap: 'wrap',
          alignItems: 'center',
        }}
      >
        <input
          value={pn}
          onChange={(e) => setPn(e.target.value)}
          placeholder=""
          className="input"
          style={{ flex: '1 1 320px', minWidth: 200 }}
        />
        <select
          value={ccy}
          onChange={(e) => setCcy(e.target.value)}
          className="select"
          style={{ width: 118 }}
          aria-label="Waluta"
        >
          <option>USD</option>
          <option>EUR</option>
        </select>
        <button type="submit" className="btn btn-primary" disabled={loading} style={{ minWidth: 128 }}>
          {loading && <span className="spinner" />}
          {loading ? 'Wyszukiwanie…' : 'Szukaj'}
        </button>
      </form>

      {/* Info banner (np. przy GPN fallback) */}
      {infoMsg && (
        <div className="banner banner-info" style={{ marginBottom: 14 }}>
          <span className="ic">{InfoIcon}</span>
          <span>{infoMsg}</span>
        </div>
      )}

      {/* Error */}
      {err && (
        <div className="banner banner-error" style={{ marginBottom: 14 }}>
          <span className="ic">{WarnIcon}</span>
          <span>
            <strong>Nie udało się wczytać części.</strong> {err}
          </span>
        </div>
      )}

      {/* Karta produktu */}
      {data && (
        <div className="card" style={{ marginBottom: 18 }}>
          {/* Part header */}
          <div className="row wrap spread" style={{ gap: 10, marginBottom: data.description ? 6 : 16 }}>
            <div className="row wrap" style={{ gap: 10, minWidth: 0 }}>
              <h2 className="h1" style={{ fontSize: 22, fontFamily: 'var(--font-mono)', letterSpacing: '-0.01em' }}>
                {data.tiPartNumber}
              </h2>
              {data.lifeCycle && (
                <span className={'badge ' + (String(data.lifeCycle).toUpperCase() === 'ACTIVE' ? 'badge-ok' : 'badge-warn')}>
                  {data.lifeCycle}
                </span>
              )}
            </div>
            {data.genericPartNumber && (
              <button
                onClick={() => loadAndScrollVariants(data.genericPartNumber!)}
                className="chip"
                title={`Load variants (OPN) for ${data.genericPartNumber}`}
              >
                GPN {data.genericPartNumber}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="5" y1="12" x2="19" y2="12" />
                  <polyline points="12 5 19 12 12 19" />
                </svg>
              </button>
            )}
          </div>

          {data.description && (
            <p className="muted" style={{ margin: '0 0 18px', fontSize: 14, maxWidth: 720 }}>{data.description}</p>
          )}

          {/* Badges: dostępność / MOQ / SPQ */}
          <div className="row wrap" style={{ gap: 8, marginBottom: 18 }}>
            <span className={'badge ' + (data.quantity ? 'badge-ok' : 'badge-warn')}>
              <span className="dot" />
              {data.quantity != null ? `${data.quantity.toLocaleString()} dostępne` : 'Brak na stanie'}
            </span>
            {data.minimumOrderQuantity != null && <span className="badge">MOQ {data.minimumOrderQuantity}</span>}
            {data.standardPackQuantity != null && <span className="badge">SPQ {data.standardPackQuantity}</span>}
          </div>

          {/* Pola opisowe */}
          <div className="grid-auto" style={{ marginBottom: 18 }}>
            <SpecField label="Typ obudowy" value={data.packageType} />
            <SpecField label="Forma pakowania" value={data.packageCarrier} />
            <SpecField label="Liczba wyprowadzeń" value={data.pinCount} />
            <SpecField label="ECCN" value={data.exportControlClassificationNumber} />
            <SpecField label="Kod HTS" value={data.htsCode} />
            <SpecField label="Custom Reel" value={data.customReel ? 'Tak' : 'Nie'} />
          </div>

          {/* Buy now */}
          {data.buyNowUrl && (
            <a
              href={data.buyNowUrl}
              target="_blank"
              rel="noreferrer"
              className="row gap-2"
              style={{ display: 'inline-flex', fontSize: 14, fontWeight: 540, marginBottom: 20 }}
            >
              Otwórz na ti.com
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <polyline points="15 3 21 3 21 9" />
                <line x1="10" y1="14" x2="21" y2="3" />
              </svg>
            </a>
          )}

          {/* Pricing + quick calc + add to order */}
          <div className="panel" style={{ marginTop: data.buyNowUrl ? 0 : 0 }}>
            <div className="row spread" style={{ marginBottom: 12 }}>
              <div>
                <div className="h3" style={{ marginBottom: 3 }}>Progi cenowe</div>
                <span className="faint small">Progi ilościowe w {ccy}</span>
              </div>
            </div>

            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 180 }}>Od ilości</th>
                    <th>Cena jedn.</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.pricing?.find((p) => p.currency === ccy) ?? data.pricing?.[0])?.priceBreaks?.map((b, idx) => (
                    <tr key={idx}>
                      <td className="tnum">{b.priceBreakQuantity.toLocaleString()}</td>
                      <td className="tnum strong">{fmt(b.price, ccy)}</td>
                    </tr>
                  )) ?? (
                    <tr>
                      <td colSpan={2} className="muted">Brak danych cenowych.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Quick calc + Add to Order */}
            <div className="row wrap" style={{ gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <div className="row" style={{ gap: 8 }}>
                <span className="label" style={{ marginBottom: 0 }}>Ilość</span>
                <QtyInput
                  value={addQty}
                  min={data.minimumOrderQuantity ?? 1}
                  onCommit={setAddQty}
                  title={data.minimumOrderQuantity ? `Min. zamówienia (MOQ): ${data.minimumOrderQuantity}` : undefined}
                />
              </div>
              <div className="row" style={{ gap: 16 }}>
                <div>
                  <div className="faint small">Jedn.</div>
                  <div className="tnum" style={{ fontWeight: 600, fontSize: 15 }}>{unitPrice != null ? fmt(unitPrice, ccy) : '—'}</div>
                </div>
                <div>
                  <div className="faint small">Razem</div>
                  <div className="tnum" style={{ fontWeight: 600, fontSize: 15 }}>{totalPrice != null ? fmt(totalPrice, ccy) : '—'}</div>
                </div>
              </div>
              <a
                href={sampleUrl ?? undefined}
                target="_blank"
                rel="noreferrer"
                className="btn"
                style={{ marginLeft: 'auto' }}
                title="Otwiera tabelę Ordering & Quality na ti.com z opcją „Request sample” (wymagane konto myTI z firmowym e-mailem i zgoda na program próbek)"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
                  <path d="m3.3 7 8.7 5 8.7-5" />
                  <path d="M12 22V12" />
                </svg>
                Zamów próbkę
              </a>
              <button
                onClick={() => {
                  if (!data) return;
                  addToCart({
                    tiPartNumber: data.tiPartNumber,
                    quantity: addQty,
                  });
                  setInfoMsg(`Dodano do koszyka: ${data.tiPartNumber} × ${addQty}. Koszyk zapamiętany w tej sesji.`);
                }}
                className="btn btn-primary"
              >
                {CheckIcon}
                Dodaj do zamówienia
              </button>
            </div>
            <p className="faint small" style={{ margin: '8px 0 0' }}>
              Program próbek TI: wymagane konto myTI z firmowym adresem e-mail i akceptacja programu. Limitowane ilości, wysyłka ground.
            </p>
          </div>
        </div>
      )}

      {/* Variants (generic) */}
      {(variantsLoading || variantsErr || variants.length > 0) && (
        <div ref={variantsRef} className="card" style={{ scrollMarginTop: 80 }}>
          <div className="card-head">
            <div className="row wrap" style={{ gap: 12, minWidth: 0, alignItems: 'center' }}>
              <h3 className="h2" style={{ fontFamily: 'var(--font-mono)' }}>
                {(data?.genericPartNumber || variants[0]?.genericPartNumber || pn || '—').trim()}
              </h3>
              {(variants[0]?.description || data?.description) && (
                <span className="muted small" style={{ maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {variants[0]?.description || data?.description}
                </span>
              )}
            </div>
            {/* narzędzia: Reload + Clear cache */}
            <div className="row" style={{ gap: 8 }}>
              <button
                onClick={() => {
                  const g = (data?.genericPartNumber || pn).trim();
                  if (!g) return;
                  try { sessionStorage.removeItem(variantsCacheKey(g, ccy)); } catch {}
                  loadVariantsByGpn(g, true); // FORCE
                }}
                className="btn btn-sm"
                title="Wymuś odświeżenie wariantów (zignoruj cache)"
              >
                Odśwież
              </button>
              <button
                onClick={() => {
                  const g = (data?.genericPartNumber || pn).trim();
                  if (!g) return;
                  try { sessionStorage.removeItem(variantsCacheKey(g, ccy)); } catch {}
                  setVariants([]);
                  setInfoMsg(`Cache wariantów dla „${g}” wyczyszczony.`);
                }}
                className="btn btn-ghost btn-sm"
                title="Wyczyść cache wariantów"
              >
                Wyczyść cache
              </button>
            </div>
          </div>

          {variantsLoading && (
            <div className="row" style={{ gap: 10, color: 'var(--text-2)' }}>
              <span className="spinner spinner-ghost" /> Wczytywanie wariantów…
            </div>
          )}

          {variantsErr && (
            <div className="banner banner-error">
              <span className="ic">{WarnIcon}</span>
              <span>Błąd wariantów: {variantsErr}</span>
            </div>
          )}

          {!variantsLoading && !variantsErr && variants.length === 0 && (
            <div className="muted">Nie znaleziono wariantów.</div>
          )}

          {variants.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Nr części</th>
                    <th
                      style={{ textAlign: 'right' }}
                      title="Cena za 1 szt. przy progu 1000 szt.; gdy próg 1000 nie istnieje — najwyższy dostępny próg poniżej 1000"
                    >
                      Cena jedn. @1000 ({ccy})
                    </th>
                    <th style={{ textAlign: 'right' }}>MOQ</th>
                    <th style={{ textAlign: 'right' }}>SPQ</th>
                    <th style={{ textAlign: 'right' }}>Dostępne</th>
                    <th style={{ textAlign: 'right' }}>Custom Reel</th>
                  </tr>
                </thead>
                <tbody>
                  {variants.map((v, i) => (
                    <tr
                      key={`${v.tiPartNumber}-${i}`}
                      onClick={() => {
                        if (loading) return;
                        setPn(v.tiPartNumber);
                        void fetchPart(undefined, v.tiPartNumber); // pobierz pełne info dla tego OPN
                      }}
                      title="Otwórz pełne dane dla tego OPN"
                      style={{ cursor: 'pointer' }}
                    >
                      <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 540 }}>{v.tiPartNumber}</td>
                      <td className="tnum" style={{ textAlign: 'right' }}>
                        {(() => {
                          const p = pickVariantDisplayPrice(v.pricing, ccy);
                          return p != null ? fmt(p, ccy) : '—';
                        })()}
                      </td>
                      <td className="tnum" style={{ textAlign: 'right' }}>{v.minimumOrderQuantity ?? '—'}</td>
                      <td className="tnum" style={{ textAlign: 'right' }}>{v.standardPackQuantity ?? '—'}</td>
                      <td className="tnum" style={{ textAlign: 'right' }}>
                        {v.quantity != null ? v.quantity.toLocaleString('en-US') : '—'}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {v.customReel == null ? <span className="faint">—</span> : v.customReel ? 'Tak' : 'Nie'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
