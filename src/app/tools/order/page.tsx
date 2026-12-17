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

const RECENTS_KEY = `ti-recent-orders:${mode}`;

function fmtMoney(v: number | undefined, ccy: string | undefined) {
  if (v == null) return '—';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: ccy ?? 'USD' }).format(v);
  } catch {
    return `${v.toFixed(2)} ${ccy ?? ''}`.trim();
  }
}

function Badge({
  children,
  color = '#111827',
  text = '#e5e7eb',
  title,
}: {
  children: React.ReactNode;
  color?: string;
  text?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      style={{
        display: 'inline-block',
        padding: '2px 8px',
        borderRadius: 999,
        background: color,
        color: text,
        fontSize: 12,
        lineHeight: 1.6,
        border: '1px solid rgba(255,255,255,0.06)',
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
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

  const modeColor = mode === 'test' ? '#0b3b1f' : '#3b0b0b';
  const modeText = mode === 'test' ? '#a7f3d0' : '#fecaca';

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
      <h1 style={{ fontSize: 28, fontWeight: 700, margin: '8px 0 6px' }}>Order</h1>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14 }}>
        <Badge color={modeColor} text={modeText} title="Order mode">
          {mode.toUpperCase()}
        </Badge>
        <span style={{ color: '#9ca3af', fontSize: 12 }}>
          endpoint: {mode === 'test' ? '/v2/store/orders/test' : '/v2/store/orders'}
        </span>
      </div>

      {/* FORM */}
      <section style={card}>
        <h2 style={h2}>Checkout & header</h2>

        <div style={grid2}>
          <div>
            <label className="block" style={label}>
              Checkout profile
            </label>
            <select value={profileId} onChange={(e) => setProfileId(e.target.value)} style={input}>
              {profiles.map((p) => (
                <option key={p.checkoutProfileId} value={p.checkoutProfileId}>
                  {p.checkoutProfileName ?? p.checkoutProfileId} — ship:{p.shippingAddressName ?? '—'} / bill:
                  {p.billingAddressName ?? '—'}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gap: 8 }}>
            <div>
              <label style={label}>Customer PO</label>
              <input value={customerPO} onChange={(e) => setCustomerPO(e.target.value)} style={input} />
            </div>
            <div>
              <label style={label}>Comment</label>
              <input value={comment} onChange={(e) => setComment(e.target.value)} style={input} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
              <input
                type="checkbox"
                checked={expedite}
                onChange={(e) => setExpedite(e.target.checked)}
              />
              <span>Expedite shipping</span>
            </label>
          </div>
        </div>
      </section>

      {/* LINES */}
      <section style={card}>
        <h2 style={h2}>Line items</h2>

        {/* add manual line */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
          <input
            placeholder="TI PN (np. SN74HC00N)"
            value={newPn}
            onChange={(e) => setNewPn(e.target.value)}
            style={{ ...input, flex: 1 }}
          />
          <QtyInput
            value={newQty}
            onCommit={setNewQty}
            style={{ ...input, width: 100 }}
          />
          <button onClick={addLine} disabled={addBusy} style={btn}>
            {addBusy ? 'Adding…' : 'Add line'}
          </button>
        </div>

        {/* table */}
        <div style={{ overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: '#111', color: '#d4d4d4' }}>
                <th style={th}>#</th>
                <th style={th}>Part</th>
                <th style={th}>Desc</th>
                <th style={thRight}>Avail</th>
                <th style={thRight}>Qty</th>
                <th style={thRight}>Unit</th>
                <th style={thRight}>Net</th>
                <th style={th}> </th>
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ padding: 12, color: '#a1a1a1' }}>
                    Cart is empty.
                  </td>
                </tr>
              )}
              {lines.map((l, i) => (
                <tr key={`${l.tiPartNumber}-${i}`} style={{ borderTop: '1px solid #1f2937' }}>
                  <td style={td}>{i + 1}</td>
                  <td style={td}>
                    <b>{l.tiPartNumber}</b>
                  </td>
                  <td style={td}>{l.description ?? '—'}</td>
                  <td style={tdRight}>{l.available != null ? l.available.toLocaleString() : '—'}</td>
                  <td style={tdRight}>
                    <QtyInput
                      value={l.quantity}
                      onCommit={(n) => updateQty(i, n)}
                      style={{ ...input, width: 90 }}
                    />
                  </td>
                  <td style={tdRight}>{fmtMoney(l.unit, l.currency)}</td>
                  <td style={tdRight}>{fmtMoney(l.net, l.currency)}</td>
                  <td style={td}>
                    <button onClick={() => removeLine(i)} style={btnGhost}>
                      remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            {lines.length > 0 && (
              <tfoot>
                <tr style={{ borderTop: '1px solid #1f2937' }}>
                  <td colSpan={6} style={{ ...tdRight, fontWeight: 700 }}>
                    Subtotal
                  </td>
                  <td style={{ ...tdRight, fontWeight: 700 }}>
                    {fmtMoney(cartSubtotal, lines[0]?.currency ?? 'USD')}
                  </td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {/* ACTIONS */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
        <button onClick={openConfirmation} disabled={!canCreate} style={btnPrimary}>
          Review order
        </button>
        <span style={{ color: '#9ca3af', fontSize: 12 }}>
          Nothing is sent to TI until you confirm in the review panel.
        </span>
        {createErr && (
          <div style={{ marginLeft: 8, flex: 1 }}>
            <ErrorBanner>{createErr}</ErrorBanner>
          </div>
        )}
      </div>

      {/* CREATE RESPONSE */}
      {createRes?.orderInfo && (
        <section style={card}>
          <h2 style={h2}>Create response</h2>

          <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}>
            <div style={{ fontSize: 14 }}>
              Order #: <b>{createRes.orderInfo.orderNumber ?? '—'}</b>
            </div>
            <button
              onClick={() => navigator.clipboard.writeText(createRes.orderInfo?.orderNumber ?? '')}
              style={btnGhost}
            >
              Copy
            </button>
            <Badge color={modeColor} text={modeText}>
              via {mode === 'test' ? '/v2/store/orders/test' : '/v2/store/orders'}
            </Badge>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <CardKV
              title="Status"
              rows={[
                ['Order status', createRes.orderInfo.orderStatus ?? '—'],
                [
                  'Date',
                  createRes.orderInfo.orderDate
                    ? new Date(createRes.orderInfo.orderDate).toLocaleString()
                    : '—',
                ],
                ['PO', createRes.orderInfo.customerPurchaseOrderNumber ?? '—'],
              ]}
            />
            <CardKV
              title="Totals"
              rows={[
                [
                  'Subtotal',
                  fmtMoney(
                    createRes.orderInfo.totalOrderSummary?.subTotal,
                    createRes.orderInfo.currencyCode
                  ),
                ],
                [
                  'Shipping (est.)',
                  fmtMoney(
                    createRes.orderInfo.totalOrderSummary?.estimatedShippingCost ?? undefined,
                    createRes.orderInfo.currencyCode
                  ),
                ],
                [
                  'Taxes (est.)',
                  fmtMoney(
                    createRes.orderInfo.totalOrderSummary?.estimatedTaxes ?? undefined,
                    createRes.orderInfo.currencyCode
                  ),
                ],
                [
                  'Order total',
                  fmtMoney(
                    createRes.orderInfo.totalOrderSummary?.orderTotal,
                    createRes.orderInfo.currencyCode
                  ),
                ],
              ]}
            />
          </div>

          <div style={{ marginTop: 12 }}>
            <h3 style={h3}>Items</h3>
            <div style={{ overflow: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#111', color: '#d4d4d4' }}>
                    <th style={th}>#</th>
                    <th style={th}>Part</th>
                    <th style={th}>Desc</th>
                    <th style={thRight}>Qty</th>
                    <th style={thRight}>Unit</th>
                    <th style={thRight}>Net</th>
                    <th style={th}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(createRes.orderInfo.lineItems ?? []).map((li, i) => (
                    <tr key={i} style={{ borderTop: '1px solid #1f2937' }}>
                      <td style={td}>{i + 1}</td>
                      <td style={td}>
                        <b>{li.tiPartNumber}</b>
                      </td>
                      <td style={td}>{li.tiPartDescription ?? '—'}</td>
                      <td style={tdRight}>{li.quantity ?? '—'}</td>
                      <td style={tdRight}>{fmtMoney(li.unitPrice, createRes.orderInfo?.currencyCode)}</td>
                      <td style={tdRight}>{fmtMoney(li.netPrice, createRes.orderInfo?.currencyCode)}</td>
                      <td style={td}>{li.status ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* RETRIEVE */}
      <section style={card}>
        <h2 style={h2}>Retrieve</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
          <input
            placeholder="Order number (e.g. T05979925)"
            value={lastOrder}
            onChange={(e) => setLastOrder(e.target.value)}
            style={{ ...input, width: 260 }}
          />
          <button onClick={() => onRetrieve(lastOrder)} disabled={retrieveBusy} style={btn}>
            {retrieveBusy ? 'Retrieving…' : 'Retrieve order'}
          </button>
          {retrieveErr && <span style={{ color: '#ef4444', fontSize: 13 }}>Error: {retrieveErr}</span>}
        </div>

        {retrieveRes?.orderInfo && (
          <div style={{ marginTop: 8 }}>
            <CardKV
              title={`Order ${retrieveRes.orderInfo.orderNumber ?? ''}`}
              rows={[
                ['Status', retrieveRes.orderInfo.orderStatus ?? '—'],
                [
                  'Date',
                  retrieveRes.orderInfo.orderDate
                    ? new Date(retrieveRes.orderInfo.orderDate).toLocaleString()
                    : '—',
                ],
                ['Currency', retrieveRes.orderInfo.currencyCode ?? '—'],
                [
                  'Total',
                  fmtMoney(
                    retrieveRes.orderInfo.totalOrderSummary?.orderTotal,
                    retrieveRes.orderInfo.currencyCode
                  ),
                ],
              ]}
            />

            <div style={{ marginTop: 10 }}>
              <h3 style={h3}>Items</h3>
              <div style={{ overflow: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#111', color: '#d4d4d4' }}>
                      <th style={th}>#</th>
                      <th style={th}>Part</th>
                      <th style={th}>Desc</th>
                      <th style={thRight}>Qty</th>
                      <th style={thRight}>Unit</th>
                      <th style={thRight}>Net</th>
                      <th style={th}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(retrieveRes.orderInfo.lineItems ?? []).map((li, i) => (
                      <tr key={i} style={{ borderTop: '1px solid #1f2937' }}>
                        <td style={td}>{i + 1}</td>
                        <td style={td}>
                          <b>{li.tiPartNumber}</b>
                        </td>
                        <td style={td}>{li.tiPartDescription ?? '—'}</td>
                        <td style={tdRight}>{li.quantity ?? '—'}</td>
                        <td style={tdRight}>{fmtMoney(li.unitPrice, retrieveRes.orderInfo?.currencyCode)}</td>
                        <td style={tdRight}>{fmtMoney(li.netPrice, retrieveRes.orderInfo?.currencyCode)}</td>
                        <td style={td}>{li.status ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* HISTORY */}
      {history.length > 0 && (
        <section style={card}>
          <h2 style={h2}>History (local)</h2>
          <div style={{ overflow: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: '#111', color: '#d4d4d4' }}>
                  <th style={th}>Order #</th>
                  <th style={th}>Date</th>
                  <th style={thRight}>Total</th>
                  <th style={th}> </th>
                </tr>
              </thead>
              <tbody>
                {history.map((h, i) => (
                  <tr key={i} style={{ borderTop: '1px solid #1f2937' }}>
                    <td style={td}>{h.order}</td>
                    <td style={td}>{new Date(h.date).toLocaleString()}</td>
                    <td style={tdRight}>{h.total != null ? h.total.toFixed(2) : '—'}</td>
                    <td style={td}>
                      <button
                        onClick={() => {
                          setLastOrder(h.order);
                          onRetrieve(h.order);
                        }}
                        style={btnGhost}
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
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 50,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            background: 'rgba(0,0,0,0.62)',
            backdropFilter: 'blur(2px)',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeConfirmation();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Order confirmation"
            style={{
              width: '100%',
              maxWidth: 780,
              maxHeight: '92vh',
              overflow: 'auto',
              border: `1px solid ${mode === 'live' ? '#991b1b' : '#1d4ed8'}`,
              borderRadius: 16,
              background: '#0c0c0c',
              boxShadow: '0 24px 80px rgba(0,0,0,0.55)',
            }}
          >
            {/* HEADER */}
            <div style={{ padding: '16px 16px 12px', borderBottom: '1px solid #222' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Order confirmation</h2>
                <Badge color={modeColor} text={modeText} title="Order mode">
                  {mode.toUpperCase()}
                </Badge>
                <span style={{ color: '#9ca3af', fontSize: 12 }}>
                  endpoint: {mode === 'test' ? '/v2/store/orders/test' : '/v2/store/orders'}
                </span>
              </div>
              <p style={{ margin: '8px 0 0', color: '#9ca3af', fontSize: 13 }}>
                The order has <b>not been placed yet</b>. Confirming sends it to TI and finalizes the purchase.
              </p>
            </div>

            {/* LIVE WARNING */}
            {mode === 'live' && (
              <div
                style={{
                  margin: '12px 16px 0',
                  border: '1px solid #7f1d1d',
                  background: '#1f0b0b',
                  color: '#fecaca',
                  padding: '8px 10px',
                  borderRadius: 8,
                  fontSize: 13,
                }}
              >
                <b>LIVE mode</b> — confirming places a real order with TI.
              </div>
            )}

            {/* BODY */}
            <div style={{ padding: 16, display: 'grid', gap: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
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
                <h3 style={h3}>Line items</h3>
                <div style={{ overflow: 'auto', border: '1px solid #222', borderRadius: 10 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: '#111', color: '#d4d4d4' }}>
                        <th style={th}>#</th>
                        <th style={th}>Part</th>
                        <th style={th}>Desc</th>
                        <th style={thRight}>Qty</th>
                        <th style={thRight}>Unit</th>
                        <th style={thRight}>Net</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l, i) => (
                        <tr key={`${l.tiPartNumber}-${i}`} style={{ borderTop: '1px solid #1f2937' }}>
                          <td style={td}>{i + 1}</td>
                          <td style={td}>
                            <b>{l.tiPartNumber}</b>
                          </td>
                          <td style={td}>{l.description ?? '—'}</td>
                          <td style={tdRight}>{l.quantity}</td>
                          <td style={tdRight}>{fmtMoney(l.unit, l.currency)}</td>
                          <td style={tdRight}>{fmtMoney(l.net, l.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {createErr && <ErrorBanner>{createErr}</ErrorBanner>}

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center' }}>
                <button onClick={closeConfirmation} disabled={createBusy} style={btnGhost}>
                  Edit order
                </button>
                <button onClick={placeOrder} disabled={createBusy} style={btnPrimary}>
                  {createBusy ? 'Placing order…' : `Confirm & place order (${mode.toUpperCase()})`}
                </button>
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
    <div style={{ border: '1px solid #222', borderRadius: 12, background: '#0f0f0f', padding: 12 }}>
      <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 700 }}>{title}</h3>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        {rows.map(([k, v], i) => (
          <div key={i} style={{ display: 'contents' }}>
            <div style={{ color: '#9ca3af', fontSize: 12 }}>{k}</div>
            <div style={{ fontSize: 13 }}>{v}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ErrorBanner({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        border: '1px solid #7f1d1d',
        background: '#1f0b0b',
        color: '#fecaca',
        padding: '8px 10px',
        borderRadius: 8,
        fontSize: 13,
      }}
    >
      {children}
    </div>
  );
}

/* ─────────── Styles ─────────── */

const card: React.CSSProperties = {
  border: '1px solid #222',
  borderRadius: 16,
  background: '#0b0b0b',
  padding: 16,
  marginBottom: 12,
};

const h2: React.CSSProperties = { margin: '0 0 10px', fontSize: 18, fontWeight: 700 };
const h3: React.CSSProperties = { margin: '0 0 6px', fontSize: 15, fontWeight: 700 };

const label: React.CSSProperties = { display: 'block', marginBottom: 6, fontSize: 12, color: '#9ca3af' };
const input: React.CSSProperties = {
  border: '1px solid #222',
  borderRadius: 10,
  background: '#0f0f0f',
  color: '#eaeaea',
  padding: '8px 10px',
};
const btn: React.CSSProperties = {
  border: '1px solid #222',
  borderRadius: 8,
  background: '#111',
  color: '#eaeaea',
  padding: '8px 12px',
  cursor: 'pointer',
};
const btnPrimary: React.CSSProperties = { ...btn, background: '#1a1a1a', fontWeight: 700 };
const btnGhost: React.CSSProperties = { ...btn, background: '#0b0b0b' };

const th: React.CSSProperties = {
  textAlign: 'left',
  padding: '8px 10px',
  fontWeight: 600,
  fontSize: 12,
  borderBottom: '1px solid #1f2937',
  whiteSpace: 'nowrap',
};
const thRight: React.CSSProperties = { ...th, textAlign: 'right' as const };
const td: React.CSSProperties = { padding: '8px 10px', fontSize: 13, verticalAlign: 'top' };
const tdRight: React.CSSProperties = { ...td, textAlign: 'right' as const };

const grid2: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 12,
};
