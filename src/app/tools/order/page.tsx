'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getCart, setCart, clearCart } from '@/lib/cart';
import QtyInput from '@/components/QtyInput';

/* ─────────── Types ─────────── */

type CartItemBasic = { tiPartNumber: string; quantity: number };

type PriceBreak = { priceBreakQuantity: number; price: number };
type PricingTier = { currency: string; priceBreaks: PriceBreak[] };
type InventoryPart = {
  tiPartNumber: string;
  description?: string;
  quantity?: number; // available to ship
  pricing?: PricingTier[];
  minimumOrderQuantity?: number;
  standardPackQuantity?: number;
  customReel?: boolean;
};

type CartLine = CartItemBasic & {
  description?: string;
  available?: number;
  unit?: number;
  net?: number;
  currency?: string;
  standardPackQuantity?: number; // SPQ
  minimumOrderQuantity?: number; // MOQ
  customReelAvailable?: boolean; // TI oferuje Custom Reel dla tego wariantu
  customReelOn?: boolean; // użytkownik włączył Custom Reel (przesłane jako customReelIndicator)
};

type CheckoutProfile = {
  checkoutProfileId: string;
  checkoutProfileName?: string;
  shippingAddressName?: string;
  billingAddressName?: string;
};

type OrderLineItem = {
  customerLineItemNumber: number | string;
  tiPartNumber: string;
  quantity: number;
  customReelIndicator?: boolean;
};

type OrderInfo = {
  orderNumber?: string;
  orderStatus?: string;
  orderDate?: string;
  currencyCode?: string;
  customerPurchaseOrderNumber?: string;
  totalOrderSummary?: {
    subTotal?: number;
    estimatedShippingCost?: number | null;
    estimatedTaxes?: number | null;
    orderTotal?: number;
  };
  notifications?: Array<{ topic?: string; detail?: string; message?: string }>;
  lineItems?: Array<{
    tiLineItemNumber?: string;
    customerLineItemNumber?: string;
    tiPartNumber?: string;
    tiPartDescription?: string;
    quantity?: number;
    unitPrice?: number;
    netPrice?: number;
    status?: string;
    fees?: Array<{ type?: string; amount?: number }>;
    discounts?: Array<{ type?: string; amount?: number }>;
    notifications?: Array<{ topic?: string; detail?: string; message?: string }>;
    packageInformation?: {
      carrier?: string;
      delivery?: Array<{ type?: string; quantity?: number }>;
    };
  }>;
};

type ShipQuote = {
  levels: Array<{ level: string; rate: number }>;
  currency: string;
  region: string;
};

type OrderResult = { orderInfo?: OrderInfo };

/* ─────────── Helpers ─────────── */

const mode = (process.env.NEXT_PUBLIC_TI_ORDER_MODE ?? 'test')
  .toString()
  .toLowerCase() as 'test' | 'live';

const isLive = mode === 'live';
const ENDPOINT = isLive ? '/v2/store/orders' : '/v2/store/orders/test';
const MODE_CLASS = isLive ? 'badge-live' : 'badge-ok';

function fmtMoney(v: number | undefined, ccy: string | undefined) {
  if (v == null) return '—';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: ccy ?? 'USD' }).format(v);
  } catch {
    return `${v.toFixed(2)} ${ccy ?? ''}`.trim();
  }
}

/* Wycena wysyłki — live: GET /v2/store/orders/deliveryCost (proxied przez
   /api/ti-order/delivery-cost). Poniższy szacunek zostaje tylko jako etykietowany
   fallback, gdy live wycena nie jest dostępna (np. brak sieci / błąd TI). */
const SHIPPING_ESTIMATE_USD = { standard: 7, expedite: 25 };
const USD_PER_EUR = 1.08; // stały kurs referencyjny — tylko do wyświetlania fallbacku
function shippingEstimate(expedite: boolean, ccy: string): number {
  const usd = expedite ? SHIPPING_ESTIMATE_USD.expedite : SHIPPING_ESTIMATE_USD.standard;
  if (ccy === 'EUR') return Math.round((usd / USD_PER_EUR) * 100) / 100;
  return usd;
}

/* Opłata Custom Reel — TI w specyfikacji pokazuje 7 USD per pozycja (w live testach
   często bywała „waived”/zwracana). UI pokazuje ją jako etykietowany szacunek, gdy
   użytkownik włączy Custom Reel; ostateczną kwotę TI naliczy przy złożeniu zamówienia. */
const CUSTOM_REEL_FEE = { USD: 7, EUR: 6.5 };
function customReelFeePerLine(ccy: string): number {
  return ccy === 'EUR' ? CUSTOM_REEL_FEE.EUR : CUSTOM_REEL_FEE.USD;
}

function priceForQty(tier: PricingTier | undefined, qty: number): number | undefined {
  if (!tier?.priceBreaks?.length || qty <= 0) return undefined;
  const sorted = tier.priceBreaks.slice().sort((a, b) => a.priceBreakQuantity - b.priceBreakQuantity);
  let p: number | undefined;
  for (const br of sorted) {
    if (qty >= br.priceBreakQuantity) p = br.price;
    else break;
  }
  return p;
}

async function fetchInventory(pn: string, ccy: string) {
  const r = await fetch(`/api/ti-inventory/part?pn=${encodeURIComponent(pn)}&ccy=${ccy}`);
  const j = await r.json();
  if (!r.ok || !j.ok) throw new Error(j?.error ?? 'Błąd odczytu stanu');
  return j.data as InventoryPart;
}

async function enrichLine(pn: string, qty: number, ccy: string): Promise<Partial<CartLine>> {
  const inv = await fetchInventory(pn, ccy);
  // Wybierz tier w żądanej walucie (fallback: pierwszy tier) – analogicznie jak pickUnitPrice() w tools/inventory
  const tier = inv.pricing?.find((t) => t.currency === ccy) ?? inv.pricing?.[0];
  const unit = priceForQty(tier, qty);
  return {
    description: inv.description,
    available: inv.quantity ?? undefined,
    unit: unit,
    net: unit != null ? unit * qty : undefined,
    currency: tier?.currency ?? ccy,
    standardPackQuantity: inv.standardPackQuantity,
    minimumOrderQuantity: inv.minimumOrderQuantity,
    customReelAvailable: inv.customReel === true,
  };
}

function extractTiErrorMessage(json: any, fallback: string, status?: number) {
  const err = json?.error ?? json?.errors ?? json;
  let msgs: string[] = [];

  const pick = (e: any) => e?.message || e?.reason || e?.errorCode || e?.Code || e?.Message;

  if (Array.isArray(err)) msgs = err.map(pick).filter(Boolean);
  else if (typeof err === 'string') msgs = [err];
  else if (err && typeof err === 'object') {
    if (Array.isArray(err.errors)) msgs = err.errors.map(pick).filter(Boolean);
    else if (err.message || err.reason) msgs = [err.message || err.reason];
  }

  const prefix =
    status && status >= 500
      ? `Problem usługi TI (HTTP ${status})`
      : status
      ? `Błąd TI (HTTP ${status})`
      : `Błąd TI`;

  return msgs.length ? `${prefix}: ${msgs.join(' | ')}` : `${prefix}: ${fallback}`;
}

/** Normalizuje odpowiedź create do jednego kształtu */
function normalizeToOrderInfo(result: any): OrderResult | null {
  if (!result) return null;
  // najczęściej: { orderInfo: {...} }
  if (result.orderInfo) return { orderInfo: result.orderInfo as OrderInfo };
  // czasem backend zwraca { result: { orderInfo } }
  if (result.result?.orderInfo) return { orderInfo: result.result.orderInfo as OrderInfo };
  // albo { result } gdzie result już jest orderInfo
  if (result.result && (result.result.orderNumber || result.result.lineItems)) {
    return { orderInfo: result.result as OrderInfo };
  }
  // fallback – jeśli wygląda jak OrderInfo
  if (result.orderNumber || result.lineItems) return { orderInfo: result as OrderInfo };
  return null;
}

function linesLabel(n: number) {
  if (n === 1) return 'pozycja';
  const d10 = n % 10;
  const d100 = n % 100;
  if (d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14)) return 'pozycje';
  return 'pozycji';
}

/* ─────────── Icons ─────────── */

const WarnIcon = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);
const PlusIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);

function ModeBadge({ title }: { title?: string }) {
  return (
    <span className={'badge ' + MODE_CLASS} title={title}>
      <span className="dot" />
      {mode.toUpperCase()}
    </span>
  );
}

/* ─────────── Page ─────────── */

export default function OrderPage() {
  // checkout profile
  const [profiles, setProfiles] = useState<CheckoutProfile[]>([]);
  const [profileId, setProfileId] = useState<string>('');

  // form
  const [comment, setComment] = useState<string>('dev test run');
  const [expedite, setExpedite] = useState<boolean>(false);
  const [currency, setCurrency] = useState<string>('USD');

  // cart / lines
  const [lines, setLines] = useState<CartLine[]>([]);
  const cartSubtotal = useMemo(() => lines.reduce((s, l) => s + (l.net ?? 0), 0), [lines]);
  const totalQty = useMemo(() => lines.reduce((s, l) => s + (l.quantity || 0), 0), [lines]);

  // live wycena wysyłki (TI deliveryCost)
  const [shipQuote, setShipQuote] = useState<ShipQuote | null>(null);
  const [shipQuoteErr, setShipQuoteErr] = useState<string | null>(null);
  const [shipBusy, setShipBusy] = useState(false);

  // Custom Reel — liczba pozycji z włączoną opcją + szacowana opłata
  const crLines = lines.filter((l) => l.customReelOn).length;
  const crFee = crLines > 0 ? crLines * customReelFeePerLine(currency) : 0;

  // koszt wysyłki: live (najniższy poziom = economy) albo etykietowany fallback
  const liveShipRate = useMemo(() => {
    if (!shipQuote?.levels?.length) return undefined;
    return Math.min(...shipQuote.levels.map((l) => l.rate));
  }, [shipQuote]);
  const shippingShown = liveShipRate ?? shippingEstimate(expedite, currency);
  const isShippingFallback = liveShipRate == null;
  const cartTotalEstimate = cartSubtotal + shippingShown + crFee;
  const canCreate = lines.length > 0 && !!profileId;

  /* live wycena wysyłki — debounced fetch przy zmianie ilości/waluty */
  useEffect(() => {
    if (!lines.length || totalQty <= 0) {
      setShipQuote(null);
      setShipQuoteErr(null);
      setShipBusy(false);
      return;
    }
    let cancelled = false;
    setShipBusy(true);
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/ti-order/delivery-cost?quantity=${encodeURIComponent(totalQty)}&ccy=${encodeURIComponent(currency)}`);
        const j = await r.json();
        if (cancelled) return;
        if (j?.ok && j.data) {
          setShipQuote(j.data as ShipQuote);
          setShipQuoteErr(null);
        } else {
          setShipQuote(null);
          setShipQuoteErr(j?.error ?? 'Błąd wyceny wysyłki');
        }
      } catch {
        if (!cancelled) {
          setShipQuote(null);
          setShipQuoteErr('Błąd wyceny wysyłki');
        }
      } finally {
        if (!cancelled) setShipBusy(false);
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [totalQty, currency, lines.length]);

  // create
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [createRes, setCreateRes] = useState<OrderResult | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [previewPO, setPreviewPO] = useState('');

  /* load profiles */
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/ti-checkout/profiles');
        const j = await r.json();
        if (j?.ok && Array.isArray(j.data)) {
          setProfiles(j.data as CheckoutProfile[]);
          if (!profileId && j.data[0]?.checkoutProfileId) {
            setProfileId(j.data[0].checkoutProfileId);
          }
        }
      } catch {
        /* ignore */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* load & enrich cart */
  useEffect(() => {
    (async () => {
      const baseCart = getCart(); // [{pn, qty}]
      if (!baseCart.length) return;
      const enriched: CartLine[] = [];
      for (const it of baseCart) {
        // odzyskaj zapisany wybór Custom Reel (z localStorage)
        const crOn: boolean = it.customReel === true;
        try {
          const extra = await enrichLine(it.tiPartNumber, it.quantity, currency);
          enriched.push({ ...it, ...extra, customReelOn: crOn });
        } catch {
          enriched.push({ ...it, customReelOn: crOn });
        }
      }
      setLines(enriched);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* persist cart (basic shape + wybór Custom Reel, by przetrwał nawigację) */
  useEffect(() => {
    const basics: CartItemBasic[] = lines.map((l) => ({
      tiPartNumber: l.tiPartNumber,
      quantity: l.quantity,
      customReel: l.customReelOn === true ? true : undefined,
    }));
    setCart(basics);
  }, [lines]);

  /* zmiana waluty — odśwież ceny/dostępność pozycji w nowej walucie (analogicznie jak w Szukaj) */
  const prevCurrency = useRef(currency);
  useEffect(() => {
    const prev = prevCurrency.current;
    prevCurrency.current = currency;
    if (prev === currency) return;
    if (!lines.length) return;
    (async () => {
      const next: CartLine[] = [];
      for (const l of lines) {
        try {
          const extra = await enrichLine(l.tiPartNumber, l.quantity, currency);
          next.push({ ...l, ...extra });
        } catch {
          next.push(l);
        }
      }
      setLines(next);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currency]);

  /* add manual line */
  const [newPn, setNewPn] = useState('');
  const [newQty, setNewQty] = useState(1);
  const [addBusy, setAddBusy] = useState(false);
  async function addLine() {
    if (!newPn.trim() || newQty <= 0) return;
    setAddBusy(true);
    try {
      const extra = await enrichLine(newPn.trim(), newQty, currency);
      setLines((prev) => [...prev, { tiPartNumber: newPn.trim(), quantity: newQty, ...extra }]);
      setNewPn('');
      setNewQty(1);
    } finally {
      setAddBusy(false);
    }
  }

  /* qty change */
  async function updateQty(idx: number, qty: number) {
    if (qty <= 0) return;
    const line = lines[idx];
    setLines((prev) => {
      const next = [...prev];
      next[idx] = { ...line, quantity: qty, net: line.unit != null ? line.unit * qty : undefined };
      return next;
    });
    try {
      const extra = await enrichLine(line.tiPartNumber, qty, currency);
      setLines((prev) => {
        const next = [...prev];
        next[idx] = { ...next[idx], ...extra, quantity: qty };
        return next;
      });
    } catch {
      /* ignore */
    }
  }

  function removeLine(idx: number) {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  }

  /* przełącz Custom Reel dla pozycji (tylko gdy TI go oferuje) */
  function toggleCr(idx: number) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, customReelOn: !l.customReelOn } : l)));
  }

  /* CONFIRMATION — panel potwierdzenia przed finalizacją zakupu */
  function openConfirmation() {
    if (!canCreate) return;
    setPreviewPO(`TEST-PO-${Date.now()}`);
    setCreateErr(null);
    setConfirming(true);
  }

  function closeConfirmation() {
    if (!createBusy) setConfirming(false);
  }

  /* CREATE (envelope: { order }) — prosty payload zgodny z legacy */
  async function placeOrder() {
    if (!canCreate) return;
    setCreateBusy(true);
    setCreateErr(null);
    setCreateRes(null);
    try {
      const order = {
        checkoutProfileId: profileId,
        customerPurchaseOrderNumber: previewPO || `TEST-PO-${Date.now()}`,
        customerOrderComments: comment ? [{ message: comment }] : undefined,
        expediteShipping: expedite,
        lineItems: lines.map((l, i) => ({
          customerLineItemNumber: i + 1,
          tiPartNumber: l.tiPartNumber,
          quantity: l.quantity,
          customReelIndicator: l.customReelOn === true ? true : undefined,
        })) as OrderLineItem[],
        purchaseOrderDate: new Date().toISOString(),
      };

      const res = await fetch('/api/ti-order/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order, mode }), // <── envelope
      });

      const text = await res.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* noop */
      }

      if (!res.ok || !json?.ok) {
        const msg = extractTiErrorMessage(json, text || `HTTP ${res.status}`, json?.status ?? res.status);
        throw new Error(msg);
      }

      // normalizacja, żeby zawsze było .orderInfo
      const normalized = normalizeToOrderInfo(json.result) ?? normalizeToOrderInfo(json) ?? null;
      setCreateRes(normalized);

      const orderNo =
        normalized?.orderInfo?.orderNumber ??
        json?.result?.orderInfo?.orderNumber ??
        json?.result?.orderNumber ??
        '';

      clearCart();
      setLines([]);
      setConfirming(false);
    } catch (e: any) {
      setCreateErr(e?.message ?? 'Tworzenie nie powiodło się');
    } finally {
      setCreateBusy(false);
    }
  }

  const selectedProfile = profiles.find((p) => p.checkoutProfileId === profileId);

  /* Esc — zamyka panel potwierdzenia */
  useEffect(() => {
    if (!confirming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeConfirmation();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirming, createBusy]);

  /* ─────────── UI ─────────── */

  return (
    <div>
      {/* Header */}
      <div className="row spread wrap" style={{ marginBottom: 20, gap: 12 }}>
        <div>
          <h1 className="h1" style={{ marginBottom: 4 }}>Zamówienie</h1>
          <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
            Utwórz koszyk, przejrzyj go, a następnie złóż zamówienie przez Store API.
          </p>
        </div>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <ModeBadge title="Tryb zamówień" />
          <span className="faint small hide-sm">
            endpoint <code>{ENDPOINT}</code>
          </span>
        </div>
      </div>

      {/* FORM */}
      <section className="card" style={{ marginBottom: 16 }}>
        <div className="card-head" style={{ marginBottom: 14 }}>
          <h2 className="h2">Rozliczenie i nagłówek</h2>
        </div>

        <div className="grid-2">
          <div style={{ display: 'grid', gap: 14 }}>
            <div>
              <label className="label" htmlFor="checkout-profile">Profil rozliczeniowy</label>
              <select
                id="checkout-profile"
                className="select"
                value={profileId}
                onChange={(e) => setProfileId(e.target.value)}
              >
                {profiles.map((p) => (
                  <option key={p.checkoutProfileId} value={p.checkoutProfileId}>
                    {p.checkoutProfileName ?? p.checkoutProfileId} — wysyłka:{p.shippingAddressName ?? '—'} / faktura:
                    {p.billingAddressName ?? '—'}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="order-ccy">Waluta</label>
              <select
                id="order-ccy"
                className="select"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                style={{ width: 130 }}
                aria-label="Waluta cen"
              >
                <option>USD</option>
                <option>EUR</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 14 }}>
            <div>
              <label className="label" htmlFor="comment">Komentarz</label>
              <input id="comment" className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
            </div>
            <label className="check" style={{ marginTop: 2 }}>
              <input type="checkbox" checked={expedite} onChange={(e) => setExpedite(e.target.checked)} />
              Pilna wysyłka
            </label>
          </div>
        </div>
      </section>

      {/* LINES */}
      <section className="card" style={{ marginBottom: 16 }}>
        <div className="card-head" style={{ marginBottom: 14 }}>
          <h2 className="h2">Pozycje</h2>
          <span className="badge">{lines.length} {linesLabel(lines.length)}</span>
        </div>

        {/* add manual line */}
        <form
          onSubmit={(e) => { e.preventDefault(); addLine(); }}
          className="row wrap"
          style={{ gap: 10, marginBottom: 16, alignItems: 'center' }}
        >
          <input
            placeholder="Numer części TI (np. SN74HC00N)"
            value={newPn}
            onChange={(e) => setNewPn(e.target.value)}
            className="input"
            style={{ flex: '1 1 240px', minWidth: 160 }}
          />
          <QtyInput value={newQty} onCommit={setNewQty} style={{ width: 92 }} />
          <button type="submit" className="btn btn-primary" disabled={addBusy}>
            {addBusy ? <span className="spinner" /> : PlusIcon}
            {addBusy ? 'Dodawanie…' : 'Dodaj pozycję'}
          </button>
        </form>

        {/* table */}
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 44 }}>#</th>
                <th>Część</th>
                <th>Opis</th>
                <th style={{ textAlign: 'right' }}>Dostępne</th>
                <th style={{ textAlign: 'right', width: 116 }}>Ilość</th>
                <th style={{ textAlign: 'right' }}>Jedn.</th>
                <th style={{ textAlign: 'right' }}>Netto</th>
                <th style={{ textAlign: 'center' }} title="Custom Reel (cut-tape / pełna szpulka) — tylko gdy TI go oferuje">Custom Reel</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 && (
                <tr>
                  <td colSpan={9}>
                    <div className="muted" style={{ padding: '6px 0' }}>
                      Koszyk jest pusty — dodaj numer części powyżej albo z wyszukiwarki.
                    </div>
                  </td>
                </tr>
              )}
              {lines.map((l, i) => (
                <tr key={`${l.tiPartNumber}-${i}`}>
                  <td className="faint">{i + 1}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 540 }}>
                    {l.tiPartNumber}
                    {l.standardPackQuantity ? (
                      <div className="faint small" style={{ marginTop: 2 }} title="Standard Pack Quantity">
                        SPQ {l.standardPackQuantity.toLocaleString()}
                        {l.minimumOrderQuantity ? ` · MOQ ${l.minimumOrderQuantity.toLocaleString()}` : ''}
                      </div>
                    ) : null}
                  </td>
                  <td className="muted" style={{ maxWidth: 260 }}>{l.description ?? '—'}</td>
                  <td className="tnum" style={{ textAlign: 'right' }}>{l.available != null ? l.available.toLocaleString() : '—'}</td>
                  <td style={{ textAlign: 'right' }}>
                    <QtyInput value={l.quantity} min={l.minimumOrderQuantity ?? 1} onCommit={(n) => updateQty(i, n)} style={{ width: 88 }} />
                  </td>
                  <td className="tnum" style={{ textAlign: 'right' }}>{fmtMoney(l.unit, l.currency)}</td>
                  <td className="tnum strong" style={{ textAlign: 'right' }}>{fmtMoney(l.net, l.currency)}</td>
                  <td style={{ textAlign: 'center' }}>
                    {l.customReelAvailable ? (
                      <label className="check" title="Poproś TI o Custom Reel (pełną szpulkę zamiast cut-tape)" style={{ margin: 0 }}>
                        <input type="checkbox" checked={!!l.customReelOn} onChange={() => toggleCr(i)} />
                        <span className="small">Tak</span>
                      </label>
                    ) : (
                      <span className="faint" title="Custom Reel niedostępny dla tego wariantu">—</span>
                    )}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button onClick={() => removeLine(i)} className="btn btn-ghost btn-sm" title="Usuń pozycję">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M3 6h18" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            {lines.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={6} style={{ textAlign: 'right' }}>Suma częściowa</td>
                  <td className="tnum" style={{ textAlign: 'right' }}>{fmtMoney(cartSubtotal, currency)}</td>
                  <td />
                  <td />
                </tr>
                <tr>
                  <td colSpan={6} style={{ textAlign: 'right' }}>
                    Wysyłka{isShippingFallback ? ' (szac.)' : ''}
                    <span className="faint small" style={{ marginLeft: 8 }}>
                      {isShippingFallback
                        ? (expedite ? 'wysyłka pilna' : 'standard')
                        : (shipBusy ? 'wyceniam…' : `wycena TI · region ${shipQuote?.region ?? '—'}`)}
                    </span>
                  </td>
                  <td className="tnum" style={{ textAlign: 'right' }}>{fmtMoney(shippingShown, currency)}</td>
                  <td />
                  <td />
                </tr>
                {crLines > 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'right' }}>
                      Opłata Custom Reel (szac.)
                      <span className="faint small" style={{ marginLeft: 8 }}>{crLines} {crLines === 1 ? 'pozycja' : 'poz.'}</span>
                    </td>
                    <td className="tnum" style={{ textAlign: 'right' }}>{fmtMoney(crFee, currency)}</td>
                    <td />
                    <td />
                  </tr>
                )}
                <tr>
                  <td colSpan={6} style={{ textAlign: 'right', fontWeight: 640 }}>Razem (szac.)</td>
                  <td className="tnum strong" style={{ textAlign: 'right', fontSize: 15 }}>{fmtMoney(cartTotalEstimate, currency)}</td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {lines.length > 0 && (
          <p className="faint small" style={{ margin: '8px 2px 0' }}>
            {isShippingFallback
              ? 'Wysyłka to koszt orientacyjny — ostateczną wycenę wyliczy TI przy złożeniu zamówienia.'
              : `Wycena wysyłki pochodzi z TI (region ${shipQuote?.region ?? '—'}); ostateczną kwotę TI potwierdzi przy złożeniu zamówienia.`}
            {' '}Opłata Custom Reel jest szacunkowa — TI naliczy ją faktycznie przy zamówieniu.
          </p>
        )}
      </section>

      {/* ACTIONS */}
      <div className="row wrap" style={{ gap: 12, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
        <button onClick={openConfirmation} disabled={!canCreate} className="btn btn-primary btn-lg">
          Przegląd zamówienia
        </button>
        <span className="faint small">Nic nie jest wysyłane do TI, dopóki nie potwierdzisz w panelu podsumowania.</span>
      </div>

      {createErr && <ErrorBanner>{createErr}</ErrorBanner>}

      {/* CREATE RESPONSE */}
      {createRes?.orderInfo && (
        <section className="card" style={{ marginBottom: 16 }}>
          <div className="card-head">
            <h2 className="h2">Zamówienie złożone</h2>
            <span className={'badge ' + MODE_CLASS}>via {ENDPOINT}</span>
          </div>

          <div className="row wrap" style={{ gap: 12, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 10, alignItems: 'center' }}>
              <span className="muted">Nr zamówienia</span>
              <code style={{ fontSize: 15, fontWeight: 600 }}>{createRes.orderInfo.orderNumber ?? '—'}</code>
            </div>
            <button
              onClick={() => navigator.clipboard.writeText(createRes.orderInfo?.orderNumber ?? '')}
              className="btn btn-sm"
            >
              Kopiuj
            </button>
            <Link href="/tools/history" className="btn btn-sm">
              Zobacz w Historii
            </Link>
          </div>

          <div className="grid-2" style={{ marginBottom: 16 }}>
            <CardKV
              title="Status"
              rows={[
                ['Status zamówienia', createRes.orderInfo.orderStatus ?? '—'],
                ['Data', createRes.orderInfo.orderDate ? new Date(createRes.orderInfo.orderDate).toLocaleString() : '—'],
                ['PO', createRes.orderInfo.customerPurchaseOrderNumber ?? '—'],
              ]}
            />
            <CardKV
              title="Sumy"
              rows={[
                ['Suma częściowa', fmtMoney(createRes.orderInfo.totalOrderSummary?.subTotal, createRes.orderInfo.currencyCode)],
                ['Wysyłka (szac.)', fmtMoney(createRes.orderInfo.totalOrderSummary?.estimatedShippingCost ?? undefined, createRes.orderInfo.currencyCode)],
                ['Podatki (szac.)', fmtMoney(createRes.orderInfo.totalOrderSummary?.estimatedTaxes ?? undefined, createRes.orderInfo.currencyCode)],
                ['Razem', fmtMoney(createRes.orderInfo.totalOrderSummary?.orderTotal, createRes.orderInfo.currencyCode)],
              ]}
            />
          </div>

          {Array.isArray(createRes.orderInfo.notifications) && createRes.orderInfo.notifications.length > 0 && (
            <div className="banner" style={{ marginBottom: 16 }}>
              <div style={{ display: 'grid', gap: 6 }}>
                {createRes.orderInfo.notifications.map((n, i) => (
                  <div key={i} style={{ fontSize: 13.5, color: 'var(--text-1)' }}>
                    {n.topic ? <b>{n.topic}</b> : null}
                    {n.topic && (n.detail ?? n.message) ? ' — ' : ''}
                    {n.detail ?? n.message}
                  </div>
                ))}
              </div>
            </div>
          )}

          <ItemsTable orderInfo={createRes.orderInfo} />
        </section>
      )}

      {/* ORDER CONFIRMATION — panel przed finalizacją zakupu */}
      {confirming && (
        <div
          className="scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeConfirmation();
          }}
        >
          <div
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Potwierdzenie zamówienia"
          >
            {/* HEADER */}
            <div style={{ padding: '20px 22px 16px', borderBottom: '1px solid var(--line)' }}>
              <div className="row wrap" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <h2 className="h2">Przegląd i złożenie zamówienia</h2>
                <ModeBadge title="Tryb zamówień" />
                <span className="faint small hide-sm">
                  endpoint <code>{ENDPOINT}</code>
                </span>
                <button
                  className="btn btn-ghost btn-icon"
                  style={{ marginLeft: 'auto' }}
                  onClick={closeConfirmation}
                  disabled={createBusy}
                  aria-label="Zamknij"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
              <p style={{ margin: '10px 0 0', color: 'var(--text-2)', fontSize: 13.5 }}>
                Zamówienie <b>nie zostało jeszcze złożone</b>. Potwierdzenie wysyła je do TI i finalizuje zakup.
              </p>
            </div>

            {/* LIVE WARNING */}
            {isLive && (
              <div className="banner banner-error" style={{ margin: '16px 22px 0', borderRadius: 'var(--r-md)' }}>
                <span className="ic">{WarnIcon}</span>
                <span><b>Tryb LIVE</b> — potwierdzenie składa realne, opłacalne zamówienie w TI.</span>
              </div>
            )}

            {/* BODY */}
            <div style={{ padding: 22, display: 'grid', gap: 16 }}>
              <div className="grid-2">
                <CardKV
                  title="Nagłówek zamówienia"
                  rows={[
                    ['Profil rozliczeniowy', selectedProfile?.checkoutProfileName ?? profileId ?? '—'],
                    ['Adres wysyłki', selectedProfile?.shippingAddressName ?? '—'],
                    ['Adres rozliczenia', selectedProfile?.billingAddressName ?? '—'],
                    ['PO klienta', previewPO || '—'],
                    ['Komentarz', comment.trim() ? comment : '—'],
                    ['Pilna wysyłka', expedite ? 'Tak' : 'Nie'],
                  ]}
                />
                <CardKV
                  title="Sumy"
                  rows={[
                    ['Liczba pozycji', String(lines.length)],
                    ['Liczba sztuk', String(lines.reduce((s, l) => s + (l.quantity || 0), 0))],
                    ['Waluta', currency],
                    ['Suma częściowa', fmtMoney(cartSubtotal, currency)],
                    [isShippingFallback ? 'Wysyłka (szac.)' : 'Wysyłka (wycena TI)', fmtMoney(shippingShown, currency)],
                    ...(crLines > 0 ? [['Opłata Custom Reel (szac.)', `${fmtMoney(crFee, currency)} (${crLines} ${crLines === 1 ? 'pozycja' : 'poz.'})`] as [string, React.ReactNode]] : []),
                    ['Razem (szac.)', <span key="cart-total-est" style={{ fontWeight: 640 }}>{fmtMoney(cartTotalEstimate, currency)}</span>],
                  ]}
                />
              </div>

              <div>
                <div className="h3" style={{ marginBottom: 8 }}>Pozycje</div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th style={{ width: 40 }}>#</th>
                        <th>Część</th>
                        <th>Opis</th>
                        <th style={{ textAlign: 'right' }}>Ilość</th>
                        <th style={{ textAlign: 'right' }}>Jedn.</th>
                        <th style={{ textAlign: 'right' }}>Netto</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l, i) => (
                        <tr key={`${l.tiPartNumber}-${i}`}>
                          <td className="faint">{i + 1}</td>
                          <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 540 }}>{l.tiPartNumber}</td>
                          <td className="muted" style={{ maxWidth: 220 }}>{l.description ?? '—'}</td>
                          <td className="tnum" style={{ textAlign: 'right' }}>{l.quantity}</td>
                          <td className="tnum" style={{ textAlign: 'right' }}>{fmtMoney(l.unit, l.currency)}</td>
                          <td className="tnum strong" style={{ textAlign: 'right' }}>{fmtMoney(l.net, l.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {createErr && <ErrorBanner>{createErr}</ErrorBanner>}

              <div className="row spread" style={{ gap: 10, alignItems: 'center' }}>
                <span className="faint small">Naciśnij <span className="kbd">Esc</span>, aby edytować</span>
                <div className="row" style={{ gap: 10 }}>
                  <button onClick={closeConfirmation} disabled={createBusy} className="btn">
                    Edytuj zamówienie
                  </button>
                  <button
                    onClick={placeOrder}
                    disabled={createBusy}
                    className={'btn btn-lg ' + (isLive ? 'btn-danger' : 'btn-primary')}
                  >
                    {createBusy && <span className="spinner" />}
                    {createBusy ? 'Składanie zamówienia…' : `Potwierdź i złóż (${mode.toUpperCase()})`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─────────── UI bits ─────────── */

function CardKV({ title, rows }: { title: string; rows: Array<[string, React.ReactNode]> }) {
  return (
    <div className="panel">
      <div className="h3" style={{ marginBottom: 12 }}>{title}</div>
      <div className="grid-2" style={{ gap: 14 }}>
        {rows.map(([k, v], i) => (
          <div key={i}>
            <div className="faint small">{k}</div>
            <div style={{ fontSize: 14, fontWeight: 540, marginTop: 2, wordBreak: 'break-word', color: 'var(--text-1)' }}>{v}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ErrorBanner({ children }: { children: React.ReactNode }) {
  return (
    <div className="banner banner-error" style={{ marginBottom: 16 }}>
      <span className="ic">{WarnIcon}</span>
      <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{children}</span>
    </div>
  );
}

type OrderLine = NonNullable<OrderInfo['lineItems']>[number];

function LineFees({ li, ccy }: { li: OrderLine; ccy?: string }) {
  const parts: React.ReactNode[] = [];
  (li.fees ?? []).forEach((f, i) => {
    parts.push(
      <div key={`f${i}`} style={{ fontSize: 12.5 }}>
        {f.type ?? 'Opłata'}: {fmtMoney(typeof f.amount === 'number' ? f.amount : undefined, ccy)}
      </div>,
    );
  });
  (li.discounts ?? []).forEach((d, i) => {
    parts.push(
      <div key={`d${i}`} style={{ fontSize: 12.5 }}>
        {d.type ?? 'Zniżka'}: {fmtMoney(typeof d.amount === 'number' ? d.amount : undefined, ccy)}
      </div>,
    );
  });
  (li.notifications ?? []).forEach((n, i) => {
    parts.push(
      <div key={`n${i}`} style={{ fontSize: 12.5 }}>
        {[n.topic, n.detail ?? n.message].filter(Boolean).join(' — ')}
      </div>,
    );
  });
  if (parts.length === 0) return <span className="faint">—</span>;
  return <div style={{ display: 'grid', gap: 2, maxWidth: 280 }}>{parts}</div>;
}

function ItemsTable({ orderInfo }: { orderInfo: OrderInfo }) {
  return (
    <div>
      <div className="h3" style={{ marginBottom: 8 }}>Pozycje</div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: 44 }}>#</th>
              <th>Część</th>
              <th>Opis</th>
              <th style={{ textAlign: 'right' }}>Ilość</th>
              <th style={{ textAlign: 'right' }}>Jedn.</th>
              <th style={{ textAlign: 'right' }}>Netto</th>
              <th>Opłaty / info</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {(orderInfo.lineItems ?? []).map((li, i) => (
              <tr key={i}>
                <td className="faint">{i + 1}</td>
                <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 540 }}>{li.tiPartNumber}</td>
                <td className="muted" style={{ maxWidth: 240 }}>{li.tiPartDescription ?? '—'}</td>
                <td className="tnum" style={{ textAlign: 'right' }}>{li.quantity ?? '—'}</td>
                <td className="tnum" style={{ textAlign: 'right' }}>{fmtMoney(li.unitPrice, orderInfo.currencyCode)}</td>
                <td className="tnum strong" style={{ textAlign: 'right' }}>{fmtMoney(li.netPrice, orderInfo.currencyCode)}</td>
                <td><LineFees li={li} ccy={orderInfo.currencyCode} /></td>
                <td>
                  {li.status ? (
                    <span className="badge badge-ok">{li.status}</span>
                  ) : (
                    <span className="faint">—</span>
                  )}
                </td>
              </tr>
            ))}
            {(orderInfo.lineItems ?? []).length === 0 && (
              <tr>
                <td colSpan={8} className="muted">Brak pozycji.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
