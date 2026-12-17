'use client';

import { useEffect, useMemo, useState } from 'react';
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
};

type CartLine = CartItemBasic & {
  description?: string;
  available?: number;
  unit?: number;
  net?: number;
  currency?: string;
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
  lineItems?: Array<{
    tiLineItemNumber?: string;
    customerLineItemNumber?: string;
    tiPartNumber?: string;
    tiPartDescription?: string;
    quantity?: number;
    unitPrice?: number;
    netPrice?: number;
    status?: string;
    packageInformation?: {
      carrier?: string;
      delivery?: Array<{ type?: string; quantity?: number }>;
    };
  }>;
};

type CreateOrRetrieveResult = { orderInfo?: OrderInfo };

type RecentOrder = { order: string; date: string; total?: number };

/* ─────────── Helpers ─────────── */

const mode = (process.env.NEXT_PUBLIC_TI_ORDER_MODE ?? 'test')
  .toString()
  .toLowerCase() as 'test' | 'live';

const isLive = mode === 'live';
const ENDPOINT = isLive ? '/v2/store/orders' : '/v2/store/orders/test';
const MODE_CLASS = isLive ? 'badge-live' : 'badge-ok';

const RECENTS_KEY = `ti-recent-orders:${mode}`;

function fmtMoney(v: number | undefined, ccy: string | undefined) {
  if (v == null) return '—';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: ccy ?? 'USD' }).format(v);
  } catch {
    return `${v.toFixed(2)} ${ccy ?? ''}`.trim();
  }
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
  if (!r.ok || !j.ok) throw new Error(j?.error ?? 'Inventory fetch failed');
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
      ? `TI service issue (HTTP ${status})`
      : status
      ? `TI error (HTTP ${status})`
      : `TI error`;

  return msgs.length ? `${prefix}: ${msgs.join(' | ')}` : `${prefix}: ${fallback}`;
}

/** Normalizuje odpowiedzi create/retrieve do jednego kształtu */
function normalizeToOrderInfo(result: any): CreateOrRetrieveResult | null {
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

/* ─────────── Recents (localStorage) ─────────── */

function loadRecents(): RecentOrder[] {
  try {
    return JSON.parse(localStorage.getItem(RECENTS_KEY) || '[]');
  } catch {
    return [];
  }
}
function saveRecents(list: RecentOrder[]) {
  localStorage.setItem(RECENTS_KEY, JSON.stringify(list.slice(0, 20)));
}
function pushRecent(rec: RecentOrder) {
  const cur = loadRecents();
  const filtered = cur.filter((r) => r.order !== rec.order);
  saveRecents([rec, ...filtered]);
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
  const [customerPO, setCustomerPO] = useState<string>('');
  const [comment, setComment] = useState<string>('dev test run');
  const [expedite, setExpedite] = useState<boolean>(false);
  const [currency, setCurrency] = useState<string>('USD');

  // cart / lines
  const [lines, setLines] = useState<CartLine[]>([]);
  const cartSubtotal = useMemo(() => lines.reduce((s, l) => s + (l.net ?? 0), 0), [lines]);
  const canCreate = lines.length > 0 && !!profileId;

  // create / retrieve
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [createRes, setCreateRes] = useState<CreateOrRetrieveResult | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [previewPO, setPreviewPO] = useState('');

  const [lastOrder, setLastOrder] = useState<string>('');
  const [retrieveBusy, setRetrieveBusy] = useState(false);
  const [retrieveErr, setRetrieveErr] = useState<string | null>(null);
  const [retrieveRes, setRetrieveRes] = useState<CreateOrRetrieveResult | null>(null);

  // history (local)
  const [history, setHistory] = useState<RecentOrder[]>([]);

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
        try {
          const extra = await enrichLine(it.tiPartNumber, it.quantity, currency);
          enriched.push({ ...it, ...extra });
        } catch {
          enriched.push({ ...it });
        }
      }
      setLines(enriched);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* persist cart (basic shape only) */
  useEffect(() => {
    const basics: CartItemBasic[] = lines.map((l) => ({ tiPartNumber: l.tiPartNumber, quantity: l.quantity }));
    setCart(basics);
  }, [lines]);

  /* load recents */
  useEffect(() => {
    setHistory(loadRecents());
  }, []);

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

  /* CONFIRMATION — panel potwierdzenia przed finalizacją zakupu */
  function openConfirmation() {
    if (!canCreate) return;
    setPreviewPO(customerPO.trim() || `TEST-PO-${Date.now()}`);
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
    setRetrieveRes(null);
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

      if (orderNo) {
        const total =
          normalized?.orderInfo?.totalOrderSummary?.orderTotal ??
          json?.result?.orderInfo?.totalOrderSummary?.orderTotal;
        pushRecent({ order: orderNo, date: new Date().toISOString(), total });
        setHistory(loadRecents());
      }

      clearCart();
      setLines([]);
      setLastOrder(orderNo);
      setConfirming(false);
    } catch (e: any) {
      setCreateErr(e?.message ?? 'Create failed');
    } finally {
      setCreateBusy(false);
    }
  }

  /* RETRIEVE */
  async function onRetrieve(orderId: string) {
    if (!orderId.trim()) return;
    setRetrieveBusy(true);
    setRetrieveErr(null);
    setRetrieveRes(null);
    try {
      const r = await fetch(`/api/ti-order/${encodeURIComponent(orderId.trim())}`);
      const text = await r.text();
      const j = text ? JSON.parse(text) : { ok: false, error: 'empty response' };

      if (!r.ok || !j.ok) {
        const msg = extractTiErrorMessage(j, text || `HTTP ${r.status}`, j?.status ?? r.status);
        throw new Error(msg);
      }

      const normalized = normalizeToOrderInfo(j.result) ?? normalizeToOrderInfo(j) ?? null;
      if (!normalized?.orderInfo) throw new Error('Unexpected retrieve payload');
      setRetrieveRes(normalized);

      // dołóż do recents (jeśli nie było)
      const total = normalized.orderInfo.totalOrderSummary?.orderTotal;
      pushRecent({ order: orderId.trim(), date: new Date().toISOString(), total });
      setHistory(loadRecents());
    } catch (e: any) {
      setRetrieveErr(e?.message ?? 'Retrieve failed');
    } finally {
      setRetrieveBusy(false);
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
          <h1 className="h1" style={{ marginBottom: 4 }}>Order</h1>
          <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
            Build a cart, review it, then place or retrieve orders through the Store API.
          </p>
        </div>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <ModeBadge title="Order mode" />
          <span className="faint small hide-sm">
            endpoint <code>{ENDPOINT}</code>
          </span>
        </div>
      </div>

      {/* FORM */}
      <section className="card" style={{ marginBottom: 16 }}>
        <div className="card-head" style={{ marginBottom: 14 }}>
          <h2 className="h2">Checkout &amp; header</h2>
        </div>

        <div className="grid-2">
          <div>
            <label className="label" htmlFor="checkout-profile">Checkout profile</label>
            <select
              id="checkout-profile"
              className="select"
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
            >
              {profiles.map((p) => (
                <option key={p.checkoutProfileId} value={p.checkoutProfileId}>
                  {p.checkoutProfileName ?? p.checkoutProfileId} — ship:{p.shippingAddressName ?? '—'} / bill:
                  {p.billingAddressName ?? '—'}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gap: 14 }}>
            <div>
              <label className="label" htmlFor="customer-po">Customer PO</label>
              <input id="customer-po" className="input" value={customerPO} onChange={(e) => setCustomerPO(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="comment">Comment</label>
              <input id="comment" className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
            </div>
            <label className="check" style={{ marginTop: 2 }}>
              <input type="checkbox" checked={expedite} onChange={(e) => setExpedite(e.target.checked)} />
              Expedite shipping
            </label>
          </div>
        </div>
      </section>

      {/* LINES */}
      <section className="card" style={{ marginBottom: 16 }}>
        <div className="card-head" style={{ marginBottom: 14 }}>
          <h2 className="h2">Line items</h2>
          <span className="badge">{lines.length} {lines.length === 1 ? 'line' : 'lines'}</span>
        </div>

        {/* add manual line */}
        <form
          onSubmit={(e) => { e.preventDefault(); addLine(); }}
          className="row wrap"
          style={{ gap: 10, marginBottom: 16, alignItems: 'center' }}
        >
          <input
            placeholder="TI part number (e.g. SN74HC00N)"
            value={newPn}
            onChange={(e) => setNewPn(e.target.value)}
            className="input"
            style={{ flex: '1 1 240px', minWidth: 160 }}
          />
          <QtyInput value={newQty} onCommit={setNewQty} style={{ width: 92 }} />
          <button type="submit" className="btn btn-primary" disabled={addBusy}>
            {addBusy ? <span className="spinner" /> : PlusIcon}
            {addBusy ? 'Adding…' : 'Add line'}
          </button>
        </form>

        {/* table */}
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 44 }}>#</th>
                <th>Part</th>
                <th>Description</th>
                <th style={{ textAlign: 'right' }}>Avail</th>
                <th style={{ textAlign: 'right', width: 116 }}>Qty</th>
                <th style={{ textAlign: 'right' }}>Unit</th>
                <th style={{ textAlign: 'right' }}>Net</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 && (
                <tr>
                  <td colSpan={8}>
                    <div className="muted" style={{ padding: '6px 0' }}>
                      Cart is empty — add a part number above, or from the Inventory tool.
                    </div>
                  </td>
                </tr>
              )}
              {lines.map((l, i) => (
                <tr key={`${l.tiPartNumber}-${i}`}>
                  <td className="faint">{i + 1}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 540 }}>{l.tiPartNumber}</td>
                  <td className="muted" style={{ maxWidth: 260 }}>{l.description ?? '—'}</td>
                  <td className="tnum" style={{ textAlign: 'right' }}>{l.available != null ? l.available.toLocaleString() : '—'}</td>
                  <td style={{ textAlign: 'right' }}>
                    <QtyInput value={l.quantity} onCommit={(n) => updateQty(i, n)} style={{ width: 88 }} />
                  </td>
                  <td className="tnum" style={{ textAlign: 'right' }}>{fmtMoney(l.unit, l.currency)}</td>
                  <td className="tnum strong" style={{ textAlign: 'right' }}>{fmtMoney(l.net, l.currency)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button onClick={() => removeLine(i)} className="btn btn-ghost btn-sm" title="Remove line">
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
                  <td colSpan={6} style={{ textAlign: 'right' }}>Subtotal</td>
                  <td className="tnum" style={{ textAlign: 'right', fontSize: 15 }}>{fmtMoney(cartSubtotal, lines[0]?.currency ?? 'USD')}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {/* ACTIONS */}
      <div className="row wrap" style={{ gap: 12, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
        <button onClick={openConfirmation} disabled={!canCreate} className="btn btn-primary btn-lg">
          Review order
        </button>
        <span className="faint small">Nothing is sent to TI until you confirm in the review panel.</span>
      </div>

      {createErr && <ErrorBanner>{createErr}</ErrorBanner>}

      {/* CREATE RESPONSE */}
      {createRes?.orderInfo && (
        <section className="card" style={{ marginBottom: 16 }}>
          <div className="card-head">
            <h2 className="h2">Order placed</h2>
            <span className={'badge ' + MODE_CLASS}>via {ENDPOINT}</span>
          </div>

          <div className="row wrap" style={{ gap: 12, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 10, alignItems: 'center' }}>
              <span className="muted">Order #</span>
              <code style={{ fontSize: 15, fontWeight: 600 }}>{createRes.orderInfo.orderNumber ?? '—'}</code>
            </div>
            <button
              onClick={() => navigator.clipboard.writeText(createRes.orderInfo?.orderNumber ?? '')}
              className="btn btn-sm"
            >
              Copy
            </button>
          </div>

          <div className="grid-2" style={{ marginBottom: 16 }}>
            <CardKV
              title="Status"
              rows={[
                ['Order status', createRes.orderInfo.orderStatus ?? '—'],
                ['Date', createRes.orderInfo.orderDate ? new Date(createRes.orderInfo.orderDate).toLocaleString() : '—'],
                ['PO', createRes.orderInfo.customerPurchaseOrderNumber ?? '—'],
              ]}
            />
            <CardKV
              title="Totals"
              rows={[
                ['Subtotal', fmtMoney(createRes.orderInfo.totalOrderSummary?.subTotal, createRes.orderInfo.currencyCode)],
                ['Shipping (est.)', fmtMoney(createRes.orderInfo.totalOrderSummary?.estimatedShippingCost ?? undefined, createRes.orderInfo.currencyCode)],
                ['Taxes (est.)', fmtMoney(createRes.orderInfo.totalOrderSummary?.estimatedTaxes ?? undefined, createRes.orderInfo.currencyCode)],
                ['Order total', fmtMoney(createRes.orderInfo.totalOrderSummary?.orderTotal, createRes.orderInfo.currencyCode)],
              ]}
            />
          </div>

          <ItemsTable orderInfo={createRes.orderInfo} />
        </section>
      )}

      {/* RETRIEVE */}
      <section className="card" style={{ marginBottom: 16 }}>
        <div className="card-head" style={{ marginBottom: 14 }}>
          <h2 className="h2">Retrieve</h2>
        </div>
        <div className="row wrap" style={{ gap: 10, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
          <input
            placeholder="Order number (e.g. T05979925)"
            value={lastOrder}
            onChange={(e) => setLastOrder(e.target.value)}
            className="input"
            style={{ width: 280, maxWidth: '100%' }}
          />
          <button onClick={() => onRetrieve(lastOrder)} disabled={retrieveBusy} className="btn">
            {retrieveBusy && <span className="spinner spinner-ghost" />}
            {retrieveBusy ? 'Retrieving…' : 'Retrieve order'}
          </button>
        </div>

        {retrieveErr && <ErrorBanner>{retrieveErr}</ErrorBanner>}

        {retrieveRes?.orderInfo && (
          <div style={{ marginTop: 14 }}>
            <CardKV
              title={`Order ${retrieveRes.orderInfo.orderNumber ?? ''}`}
              rows={[
                ['Status', retrieveRes.orderInfo.orderStatus ?? '—'],
                ['Date', retrieveRes.orderInfo.orderDate ? new Date(retrieveRes.orderInfo.orderDate).toLocaleString() : '—'],
                ['Currency', retrieveRes.orderInfo.currencyCode ?? '—'],
                ['Total', fmtMoney(retrieveRes.orderInfo.totalOrderSummary?.orderTotal, retrieveRes.orderInfo.currencyCode)],
              ]}
            />
            <div style={{ marginTop: 16 }}>
              <ItemsTable orderInfo={retrieveRes.orderInfo} />
            </div>
          </div>
        )}
      </section>

      {/* HISTORY */}
      {history.length > 0 && (
        <section className="card" style={{ marginBottom: 16 }}>
          <div className="card-head" style={{ marginBottom: 14 }}>
            <h2 className="h2">Recent orders</h2>
            <span className="faint small">stored locally in this browser</span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Order #</th>
                  <th>Date</th>
                  <th style={{ textAlign: 'right' }}>Total</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {history.map((h, i) => (
                  <tr key={i}>
                    <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 540 }}>{h.order}</td>
                    <td className="muted">{new Date(h.date).toLocaleString()}</td>
                    <td className="tnum" style={{ textAlign: 'right' }}>{h.total != null ? h.total.toFixed(2) : '—'}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        onClick={() => {
                          setLastOrder(h.order);
                          onRetrieve(h.order);
                        }}
                        className="btn btn-sm"
                      >
                        Retrieve
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
            aria-label="Order confirmation"
          >
            {/* HEADER */}
            <div style={{ padding: '20px 22px 16px', borderBottom: '1px solid var(--line)' }}>
              <div className="row wrap" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <h2 className="h2">Review &amp; place order</h2>
                <ModeBadge title="Order mode" />
                <span className="faint small hide-sm">
                  endpoint <code>{ENDPOINT}</code>
                </span>
                <button
                  className="btn btn-ghost btn-icon"
                  style={{ marginLeft: 'auto' }}
                  onClick={closeConfirmation}
                  disabled={createBusy}
                  aria-label="Close"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
              <p style={{ margin: '10px 0 0', color: 'var(--text-2)', fontSize: 13.5 }}>
                The order has <b>not been placed yet</b>. Confirming sends it to TI and finalizes the purchase.
              </p>
            </div>

            {/* LIVE WARNING */}
            {isLive && (
              <div className="banner banner-error" style={{ margin: '16px 22px 0', borderRadius: 'var(--r-md)' }}>
                <span className="ic">{WarnIcon}</span>
                <span><b>LIVE mode</b> — confirming places a real, billable order with TI.</span>
              </div>
            )}

            {/* BODY */}
            <div style={{ padding: 22, display: 'grid', gap: 16 }}>
              <div className="grid-2">
                <CardKV
                  title="Order header"
                  rows={[
                    ['Checkout profile', selectedProfile?.checkoutProfileName ?? profileId ?? '—'],
                    ['Ship to', selectedProfile?.shippingAddressName ?? '—'],
                    ['Bill to', selectedProfile?.billingAddressName ?? '—'],
                    ['Customer PO', previewPO || '—'],
                    ['Comment', comment.trim() ? comment : '—'],
                    ['Expedite shipping', expedite ? 'Yes' : 'No'],
                  ]}
                />
                <CardKV
                  title="Totals"
                  rows={[
                    ['Line count', String(lines.length)],
                    ['Units', String(lines.reduce((s, l) => s + (l.quantity || 0), 0))],
                    ['Currency', lines[0]?.currency ?? 'USD'],
                    ['Subtotal', fmtMoney(cartSubtotal, lines[0]?.currency ?? 'USD')],
                  ]}
                />
              </div>

              <div>
                <div className="h3" style={{ marginBottom: 8 }}>Line items</div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th style={{ width: 40 }}>#</th>
                        <th>Part</th>
                        <th>Description</th>
                        <th style={{ textAlign: 'right' }}>Qty</th>
                        <th style={{ textAlign: 'right' }}>Unit</th>
                        <th style={{ textAlign: 'right' }}>Net</th>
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
                <span className="faint small">Press <span className="kbd">Esc</span> to edit</span>
                <div className="row" style={{ gap: 10 }}>
                  <button onClick={closeConfirmation} disabled={createBusy} className="btn">
                    Edit order
                  </button>
                  <button
                    onClick={placeOrder}
                    disabled={createBusy}
                    className={'btn btn-lg ' + (isLive ? 'btn-danger' : 'btn-primary')}
                  >
                    {createBusy && <span className="spinner" />}
                    {createBusy ? 'Placing order…' : `Confirm & place order (${mode.toUpperCase()})`}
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

function ItemsTable({ orderInfo }: { orderInfo: OrderInfo }) {
  return (
    <div>
      <div className="h3" style={{ marginBottom: 8 }}>Items</div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: 44 }}>#</th>
              <th>Part</th>
              <th>Description</th>
              <th style={{ textAlign: 'right' }}>Qty</th>
              <th style={{ textAlign: 'right' }}>Unit</th>
              <th style={{ textAlign: 'right' }}>Net</th>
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
                <td colSpan={7} className="muted">No line items.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
