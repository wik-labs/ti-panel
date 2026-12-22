'use client';

import { useEffect, useRef, useState } from 'react';

/** ==== Minimalne typy – elastyczne (dopasują się do Twojej odpowiedzi) ==== */
type OrderLine = {
  tiPartNumber?: string;
  quantity?: number;
  unitPrice?: number;
  netPrice?: number;
  status?: string;
};

type OrderInfo = {
  orderNumber?: string;
  orderDate?: string;
  currencyCode?: string;
  orderStatus?: string;
  totalOrderSummary?: {
    orderTotal?: number;
    subTotal?: number;
    estimatedTaxes?: number;
    estimatedShippingCost?: number;
  };
  lineItems?: OrderLine[];
};

type OrderSummary = {
  orderInfo?: OrderInfo;
};

/** Wiersz listy zamówień TI (GET /v2/store/orders — zweryfikowane live 2026-12-18) */
type OrderListItem = {
  orderNumber?: string;
  orderDate?: string;
  currencyCode?: string;
  orderEntry?: string;
  customerPurchaseOrderNumber?: string;
  orderStatus?: string;
  orderedBy?: string;
  isProductionOrder?: boolean;
  numberOfLineItems?: number;
  payment?: { type?: string };
};

type AsnData = any;
type DocsList = any;

/** Numer dokumentu finansowego w trybie testowym — wymóg TI
 * (specs/financial-document-retrieve-api.yaml: „For test, the financialDocumentNumber
 * should always be passed as - 5999999999”; zweryfikowane live 2026-12-18). */
const TEST_DOC_ID = '5999999999';

/** sessionStorage: otwarte zamówienie przetrwa nawigację między kartami (w ramach zakładki) */
const ACTIVE_ORDER_KEY = 'ti-history-active';
/** localStorage: lokalna lista „ostatnich” (głównie testowe zamówienia) — bez zmian */
const RECENT_KEY = 'ti-orders-recent';

type DocRow = {
  type?: string;
  number?: string;
  date?: string;
  amount?: number | string;
  docId?: string;
};

/* ─────────── Daty ─────────── */
const MONTHS_PL = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec',
  'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
const DOW_PL = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'];
const MIN_YEAR = new Date().getFullYear() - 10;

function todayStart(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function toDateKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function fromDateKey(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}
/** "YYYY-MM-DD" → "DD.MM.RRRR" (wyświetlanie) */
function fmtKey(s: string): string {
  const d = fromDateKey(s);
  if (!d) return s;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

function fmtMoney(v: number | undefined, ccy: string | undefined) {
  if (v == null) return '—';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: ccy ?? 'USD' }).format(v);
  } catch {
    return `${v.toFixed(2)} ${ccy ?? ''}`.trim();
  }
}

/** Data TI ("2026-12-18 00:00:00.0") → Date | null (defensywnie) */
function parseTiDate(raw: unknown): Date | null {
  if (raw == null) return null;
  const s = String(raw);
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d;
}

/* ─────────── Ikony ─────────── */
const WarnIcon = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);
const ExtIcon = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    <polyline points="15 3 21 3 21 9" />
    <line x1="10" y1="14" x2="21" y2="3" />
  </svg>
);
const InfoIcon = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="16" x2="12" y2="12" />
    <line x1="12" y1="8" x2="12.01" y2="8" />
  </svg>
);
const XIcon = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

/* ─────────── Małe komponenty UI ─────────── */
function SpecField({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div className="panel">
      <div className="label" style={{ marginBottom: 5 }}>{label}</div>
      <div style={{ fontSize: 14.5, fontWeight: 540, color: 'var(--text-1)', wordBreak: 'break-word' }}>{value ?? '—'}</div>
    </div>
  );
}

/** Customowe pole daty — kalendarz bez wpisywania (brak dat przyszłych, rok ze списка). */
function DateField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<{ y: number; m: number }>(() => {
    const d = (value && fromDateKey(value)) || todayStart();
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const boxRef = useRef<HTMLDivElement | null>(null);

  const maxDate = todayStart();
  const minYM = MIN_YEAR * 12;
  const maxYM = maxDate.getFullYear() * 12 + maxDate.getMonth();
  const viewYM = view.y * 12 + view.m;

  // zamykanie: klik poza + Escape
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function openPicker() {
    const d = (value && fromDateKey(value)) || maxDate;
    setView({ y: d.getFullYear(), m: d.getMonth() });
    setOpen(true);
  }

  const years: number[] = [];
  for (let y = MIN_YEAR; y <= maxDate.getFullYear(); y++) years.push(y);

  const first = new Date(view.y, view.m, 1);
  const offset = (first.getDay() + 6) % 7; // start w poniedziałek
  const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
  const cells: Array<number | null> = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const selDate = value ? fromDateKey(value) : null;

  return (
    <div className="dp" ref={boxRef}>
      <button
        type="button"
        className="input"
        style={{ width: 150, textAlign: 'left', cursor: 'pointer', fontVariantNumeric: 'tabular-nums' }}
        onClick={() => (open ? setOpen(false) : openPicker())}
        aria-label={label}
        title={label}
      >
        {value ? fmtKey(value) : <span className="faint">{label}…</span>}
      </button>

      {open && (
        <div className="dp-menu" role="dialog" aria-label={label}>
          <div className="dp-head">
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              aria-label="Poprzedni miesiąc"
              disabled={viewYM <= minYM}
              onClick={() => setView(view.m === 0 ? { y: view.y - 1, m: 11 } : { y: view.y, m: view.m - 1 })}
            >
              ‹
            </button>
            <div className="dp-title">
              {MONTHS_PL[view.m]}{' '}
              <select
                className="input"
                style={{ display: 'inline-block', width: 88, padding: '3px 8px', fontSize: 13, marginLeft: 4 }}
                value={view.y}
                onChange={(e) => setView({ y: Number(e.target.value), m: view.m })}
                aria-label="Rok"
              >
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              aria-label="Następny miesiąc"
              disabled={viewYM >= maxYM}
              onClick={() => setView(view.m === 11 ? { y: view.y + 1, m: 0 } : { y: view.y, m: view.m + 1 })}
            >
              ›
            </button>
          </div>

          <div className="dp-grid">
            {DOW_PL.map((d) => <div key={d} className="dp-dow">{d}</div>)}
            {cells.map((d, i) => {
              if (d == null) return <div key={`b-${i}`} />;
              const date = new Date(view.y, view.m, d);
              const disabled = date > maxDate; // brak dat przyszłych
              const isSel = selDate != null && selDate.getTime() === date.getTime();
              const isToday = date.getTime() === maxDate.getTime();
              return (
                <button
                  key={d}
                  type="button"
                  disabled={disabled}
                  className={`dp-day${isSel ? ' sel' : ''}${isToday ? ' dp-today' : ''}`}
                  onClick={() => { onChange(toDateKey(date)); setOpen(false); }}
                >
                  {d}
                </button>
              );
            })}
          </div>

          <div className="dp-foot">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onChange(toDateKey(maxDate)); setOpen(false); }}>
              Dziś
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onChange(''); setOpen(false); }}>
              Wyczyść
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─────────── Strona ─────────── */
export default function HistoryPage() {
  // ---- Szczegóły otwartego zamówienia (modal) ----
  const [orderId, setOrderId] = useState('');
  const [loading, setLoading] = useState(false);
  const [order, setOrder] = useState<OrderSummary | null>(null);
  const [asn, setAsn] = useState<AsnData | null>(null);
  const [docs, setDocs] = useState<DocsList | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // ---- Lista zamówień TI ----
  const [list, setList] = useState<OrderListItem[] | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listErr, setListErr] = useState<string | null>(null);
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const [rangeHint, setRangeHint] = useState<string | null>(null);
  /** Filtr trybu: ukrywa/pokazuje wiersze TEST i LIVE (domyślnie oba widoczne) */
  const [showTest, setShowTest] = useState(true);
  const [showLive, setShowLive] = useState(true);

  // Spójne z serwerowym domyślnym trybem (src/lib/order-mode.ts): unset → 'test'
  const isTest = (process.env.NEXT_PUBLIC_TI_ORDER_MODE ?? 'test') === 'test';

  async function loadAll(idOverride?: string) {
    const id = (idOverride ?? orderId).trim();
    if (!id) return;
    setLoading(true);
    setErr(null);
    setOrder(null);
    setAsn(null);
    setDocs(null);

    try {
      // 1) Order retrieve – istniejące API aplikacji
      const r1 = await fetch(`/api/ti-order/${encodeURIComponent(id)}`);
      const j1 = await r1.json();
      if (!r1.ok || !j1?.ok) throw new Error(j1?.error ? JSON.stringify(j1.error) : 'Błąd odczytu zamówienia');
      const summary: OrderSummary = j1.result ?? j1.data ?? j1;
      setOrder(summary);

      // 2) ASN
      const r2 = await fetch(`/api/ti-order/${encodeURIComponent(id)}/asn`);
      const j2 = await r2.json();
      if (r2.ok && j2?.ok) setAsn(j2.data);

      // 3) Financial docs – lista
      const r3 = await fetch(`/api/ti-order/${encodeURIComponent(id)}/documents`);
      const j3 = await r3.json();
      if (r3.ok && j3?.ok) setDocs(j3.data);

      // zapisz do "recent" (lokalnie — wygoda, nie źródło prawdy)
      try {
        const raw = localStorage.getItem(RECENT_KEY);
        const arr: string[] = raw ? JSON.parse(raw) : [];
        if (!arr.includes(id)) {
          arr.unshift(id);
          localStorage.setItem(RECENT_KEY, JSON.stringify(arr.slice(0, 20)));
        }
      } catch {}
    } catch (e: any) {
      setErr(e?.message ?? 'Wczytywanie nie powiodło się');
    } finally {
      setLoading(false);
    }
  }

  async function loadList(start: string, end: string) {
    setListLoading(true);
    setListErr(null);
    try {
      const q = new URLSearchParams();
      if (start) q.set('startDate', start);
      if (end) q.set('endDate', end);
      const qs = q.toString();
      const r = await fetch(`/api/ti-order/list${qs ? `?${qs}` : ''}`);
      const j = await r.json();
      if (!r.ok || !j?.ok) {
        const parts = [j?.error, j?.status ? `HTTP ${j.status}` : '', j?.detail].filter(Boolean);
        throw new Error(parts.join(' — '));
      }
      setList(Array.isArray(j.data) ? j.data : []);
    } catch (e: any) {
      setList(null);
      setListErr(e?.message ?? 'Nie udało się pobrać listy zamówień');
    } finally {
      setListLoading(false);
    }
  }

  function submitRange() {
    let s = rangeStart;
    let e = rangeEnd;
    if (s && e && s > e) {
      // TI: „Start date can not be after end date" — zamieniają automatycznie
      [s, e] = [e, s];
      setRangeStart(s);
      setRangeEnd(e);
      setRangeHint('Zamieniono daty — „Od" była późniejsza niż „Do".');
    } else {
      setRangeHint(null);
    }
    loadList(s, e);
  }

  // Otwórz zamówienie (z listy, z wpisywania numeru lub z „ostatnich")
  function openOrder(id: string) {
    const clean = id.trim();
    if (!clean) return;
    setOrderId(clean);
    try { sessionStorage.setItem(ACTIVE_ORDER_KEY, clean); } catch {}
    loadAll(clean);
  }

  function closeOrder() {
    setOrderId('');
    setOrder(null);
    setAsn(null);
    setDocs(null);
    setErr(null);
    try { sessionStorage.removeItem(ACTIVE_ORDER_KEY); } catch {}
  }

  // Start: lista (domyślnie 30 dni) + przywrócenie otwartego zamówienia (modal)
  useEffect(() => {
    loadList('', '');
    let restored = '';
    try { restored = sessionStorage.getItem(ACTIVE_ORDER_KEY) ?? ''; } catch {}
    if (restored) {
      setOrderId(restored);
      loadAll(restored);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Esc zamyka modal
  const showDetail = Boolean(orderId.trim()) && (loading || order != null || asn != null || docs != null || err != null);
  useEffect(() => {
    if (!showDetail) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeOrder(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showDetail]);

  // mini „Recent" (lokalnie)
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      setRecent(raw ? JSON.parse(raw) : []);
    } catch {}
  }, []);

  const info = order?.orderInfo;
  const total = info?.totalOrderSummary?.orderTotal; // <- poprawna nazwa pola

  // Źródła listy dokumentów:
  // 1) endpoint listy TI (NIE ma go w specyfikacji — na realnym TI zwraca 400,
  //    zweryfikowane 2026-12-18), ewentualnie
  // 2) fallback: trackingAndShipping.invoices z detali zamówienia (zgodne ze spec order).
  const docRows: DocRow[] = (() => {
    const list: any[] = Array.isArray(docs?.documents) ? docs.documents : [];
    if (list.length > 0) {
      return list.map((d: any) => ({
        type: d?.type || d?.documentType,
        number: d?.documentNumber || d?.invoiceNumber || d?.financialDocumentNumber || d?.id,
        date: d?.date || d?.documentCreatedDate,
        amount: d?.amount,
        docId: isTest
          ? TEST_DOC_ID
          : d?.financialDocumentNumber || d?.id || d?.documentNumber || d?.invoiceNumber,
      }));
    }
    const lineItems: any[] = Array.isArray(info?.lineItems) ? info.lineItems : [];
    return lineItems
      .flatMap((li: any) => li?.trackingAndShipping?.invoices ?? [])
      .filter((iv: any) => iv?.number)
      .map((iv: any) => ({
        type: iv?.type || 'INVOICE',
        number: iv?.number,
        docId: isTest ? TEST_DOC_ID : iv?.number,
      }));
  })();

  const activeInList = orderId.trim().toUpperCase();
  const statusTone = (s: string) =>
    String(s).toUpperCase().includes('COMPLETE') || String(s).toUpperCase().includes('SHIPPED')
      ? 'badge-ok'
      : 'badge-accent';

  /** Lista po filtrze TEST/LIVE. Wiersz bez `isProductionOrder` (nieznany tryb)
      pozostaje widoczny, gdy włączony jest którykolwiek filtr. */
  const visibleList: OrderListItem[] = (list ?? []).filter((o) =>
    o?.isProductionOrder == null ? showTest || showLive : (o.isProductionOrder ? showLive : showTest)
  );

  return (
    <div>
      {/* Header */}
      <div className="row spread wrap" style={{ marginBottom: 20, gap: 12 }}>
        <div>
          <h1 className="h1" style={{ marginBottom: 4 }}>Historia i śledzenie</h1>
          <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
            Zamówienia z konta TI — wspólna historia niezależnie od urządzenia i przeglądarki.
            Kliknij wiersz, aby otworzyć szczegóły, wysyłki (ASN) i dokumenty.
          </p>
        </div>
      </div>

      {/* Lista zamówień TI */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head" style={{ marginBottom: 12 }}>
          <h3 className="h2">Zamówienia (TI)</h3>
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            {list && (
              <span className="badge badge-accent">
                {visibleList.length === list.length
                  ? `${list.length} ${list.length === 1 ? 'zamówienie' : 'zamówień'}`
                  : `${visibleList.length} / ${list.length} zamówień`}
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowTest((v) => !v)}
              title={showTest ? 'TEST widoczne — kliknij, aby ukryć testowe zamówienia' : 'TEST ukryte — kliknij, aby pokazać'}
              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit' }}
            >
              <span className="badge badge-ok" style={{ opacity: showTest ? 1 : 0.4 }}>
                <span className="dot" />
                TEST
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowLive((v) => !v)}
              title={showLive ? 'LIVE widoczne — kliknij, aby ukryć produkcyjne zamówienia' : 'LIVE ukryte — kliknij, aby pokazać'}
              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit' }}
            >
              <span className="badge badge-live" style={{ opacity: showLive ? 1 : 0.4 }}>LIVE</span>
            </button>
          </div>
        </div>

        {/* Filtr zakresu dat */}
        <form
          onSubmit={(e) => { e.preventDefault(); submitRange(); }}
          className="row wrap"
          style={{ gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}
        >
          <DateField label="Od" value={rangeStart} onChange={setRangeStart} />
          <DateField label="Do" value={rangeEnd} onChange={setRangeEnd} />
          <button type="submit" disabled={listLoading} className="btn" style={{ minWidth: 92 }}>
            {listLoading && <span className="spinner" />}
            Pokaż
          </button>
          <button
            type="button"
            disabled={listLoading}
            className="btn btn-ghost"
            onClick={() => { setRangeStart(''); setRangeEnd(''); setRangeHint(null); loadList('', ''); }}
          >
            Ostatnie 30 dni
          </button>
          {!rangeStart && !rangeEnd && (
            <span className="faint small" style={{ marginLeft: 'auto' }}>
              bez filtru: domyślnie ostatnie 30 dni
            </span>
          )}
        </form>

        {rangeHint && (
          <div className="banner banner-info" style={{ marginBottom: 10 }}>
            <span className="ic">{InfoIcon}</span>
            <span>{rangeHint}</span>
          </div>
        )}

        {/* Treść listy */}
        {listErr && (
          <div className="banner banner-error" style={{ marginBottom: 4 }}>
            <span className="ic">{WarnIcon}</span>
            <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{listErr}</span>
          </div>
        )}

        {listLoading && list == null && (
          <div className="row" style={{ gap: 10, padding: '14px 4px' }}>
            <span className="spinner" />
            <span className="muted small">Pobieranie listy zamówień…</span>
          </div>
        )}

        {list != null && list.length === 0 && !listLoading && (
          <div className="muted" style={{ padding: '6px 2px' }}>Brak zamówień w wybranym zakresie.</div>
        )}

        {list != null && list.length > 0 && visibleList.length === 0 && !listLoading && (
          <div className="muted" style={{ padding: '6px 2px' }}>
            Wszystkie zamówienia ukryte filtrem TEST/LIVE — kliknij w przełącznik, aby je pokazać.
          </div>
        )}

        {list != null && visibleList.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Numer</th>
                  <th>Data</th>
                  <th>Status</th>
                  <th>Tryb</th>
                  <th>Źródło</th>
                  <th style={{ textAlign: 'right' }}>Pozycje</th>
                  <th>PO klienta</th>
                </tr>
              </thead>
              <tbody>
                {visibleList.map((o) => {
                  const num = String(o?.orderNumber ?? '');
                  const isActive = num.toUpperCase() === activeInList;
                  const d = parseTiDate(o?.orderDate);
                  return (
                    <tr
                      key={num}
                      onClick={() => openOrder(num)}
                      style={{ cursor: 'pointer', outline: isActive ? '2px solid rgba(47,107,255,.45)' : 'none' }}
                      title="Kliknij, aby otworzyć zamówienie"
                    >
                      <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{num || '—'}</td>
                      <td className="muted">{d ? d.toLocaleDateString() : (o?.orderDate || '—')}</td>
                      <td>{o?.orderStatus ? <span className="badge badge-accent">{o.orderStatus}</span> : '—'}</td>
                      <td>
                        {o?.isProductionOrder == null
                          ? <span className="faint">—</span>
                          : o.isProductionOrder
                            ? <span className="badge badge-live">LIVE</span>
                            : <span className="badge badge-ok">TEST</span>}
                      </td>
                      <td className="muted">{o?.orderEntry || '—'}</td>
                      <td className="tnum" style={{ textAlign: 'right' }}>{o?.numberOfLineItems ?? '—'}</td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{o?.customerPurchaseOrderNumber || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Otwórz po numerze + lokalne „ostatnie" */}
      <div className="card" style={{ marginBottom: 16 }}>
        <form
          onSubmit={(e) => { e.preventDefault(); openOrder(orderId); }}
          className="row wrap"
          style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}
        >
          <span className="faint small" style={{ whiteSpace: 'nowrap' }}>Otwórz po numerze:</span>
          <input
            value={orderId}
            onChange={(e) => setOrderId(e.target.value)}
            placeholder="Numer zamówienia — np. T05980912"
            className="input"
            style={{ flex: '1 1 240px', minWidth: 180 }}
          />
          <button type="submit" disabled={loading} className="btn btn-primary" style={{ minWidth: 116 }}>
            {loading && <span className="spinner" />}
            {loading ? 'Wczytywanie…' : 'Wczytaj zamówienie'}
          </button>
        </form>

        {recent.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div className="faint small" style={{ marginBottom: 8 }}>Ostatnie (lokalnie)</div>
            <div className="row wrap" style={{ gap: 8, flexWrap: 'wrap' }}>
              {recent.map((id) => (
                <button
                  key={id}
                  onClick={() => openOrder(id)}
                  className="chip"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {id}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ==== Otwarte zamówienie — modal (jak panel potwierdzenia na karcie Zamówienie) ==== */}
      {showDetail && (
        <div
          className="scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeOrder();
          }}
        >
          <div className="dialog" role="dialog" aria-modal="true" aria-label="Otwarte zamówienie">
            {/* HEADER */}
            <div style={{ padding: '20px 22px 16px', borderBottom: '1px solid var(--line)' }}>
              <div className="row wrap" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <h2 className="h2" style={{ margin: 0 }}>Otwarte zamówienie</h2>
                {orderId.trim() && <code style={{ fontWeight: 600 }}>{orderId.trim()}</code>}
                {info?.orderStatus && (
                  <span className={`badge ${statusTone(String(info.orderStatus))}`}>{info.orderStatus}</span>
                )}
                <button
                  className="btn btn-ghost btn-icon"
                  style={{ marginLeft: 'auto' }}
                  onClick={closeOrder}
                  disabled={loading}
                  aria-label="Zamknij"
                >
                  {XIcon}
                </button>
              </div>
              <p style={{ margin: '10px 0 0', color: 'var(--text-2)', fontSize: 13.5 }}>
                Pozycje, wysyłki (ASN) i dokumenty finansowe zamówienia.
              </p>
            </div>

            {/* BODY */}
            <div style={{ padding: 22, display: 'grid', gap: 16 }}>
              {loading && !info && !asn && !docs ? (
                <div className="row" style={{ gap: 10, justifyContent: 'center', padding: '28px 0' }}>
                  <span className="spinner spinner-ghost" />
                  <span className="muted small">Wczytywanie zamówienia…</span>
                </div>
              ) : (
                <>
                  {err && (
                    <div className="banner banner-error">
                      <span className="ic">{WarnIcon}</span>
                      <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{err}</span>
                    </div>
                  )}

                  {/* Summary */}
                  {info && (
                    <div className="panel">
                      <div className="h3" style={{ marginBottom: 12 }}>Podsumowanie</div>
                      <div className="grid-auto" style={{ marginBottom: 18 }}>
                        <SpecField label="Numer zamówienia" value={info.orderNumber ? <code>{info.orderNumber}</code> : undefined} />
                        <SpecField label="Data" value={info.orderDate ? (parseTiDate(info.orderDate)?.toLocaleString() ?? info.orderDate) : '—'} />
                        <SpecField label="Waluta" value={info.currencyCode} />
                        <SpecField label="Status" value={info.orderStatus} />
                        <SpecField label="Razem" value={fmtMoney(total, info.currencyCode)} />
                      </div>

                      <div className="h3" style={{ marginBottom: 8 }}>Pozycje</div>
                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Część</th>
                              <th style={{ textAlign: 'right' }}>Ilość</th>
                              <th style={{ textAlign: 'right' }}>Jedn.</th>
                              <th style={{ textAlign: 'right' }}>Netto</th>
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(info.lineItems ?? []).map((li, i) => (
                              <tr key={i}>
                                <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 540 }}>{li.tiPartNumber ?? '—'}</td>
                                <td className="tnum" style={{ textAlign: 'right' }}>{li.quantity ?? '—'}</td>
                                <td className="tnum" style={{ textAlign: 'right' }}>{fmtMoney(li.unitPrice, info.currencyCode)}</td>
                                <td className="tnum strong" style={{ textAlign: 'right' }}>{fmtMoney(li.netPrice, info.currencyCode)}</td>
                                <td>{li.status ? <span className="badge badge-ok">{li.status}</span> : <span className="faint">—</span>}</td>
                              </tr>
                            ))}
                            {(!info.lineItems || info.lineItems.length === 0) && (
                              <tr>
                                <td colSpan={5} className="muted">Brak pozycji.</td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Shipments (ASN) */}
                  {asn && (
                    <div className="panel">
                      <div className="h3" style={{ marginBottom: 12 }}>Wysyłki (ASN)</div>
                      {Array.isArray(asn?.shipments) && asn.shipments.length > 0 ? (
                        <div style={{ display: 'grid', gap: 14 }}>
                          {asn.shipments.map((s: any, idx: number) => (
                            <div key={idx} className="panel">
                              <div className="row wrap" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                                <span className="badge">
                                  <span className="faint">Przewoźnik</span> {s?.carrier || s?.leg1Carrier || '—'}
                                </span>
                                <span className="badge">
                                  <span className="faint">Usługa</span> {s?.serviceLevel || '—'}
                                </span>
                                <span className="badge">
                                  <span className="faint">Data wysyłki</span> {s?.shipDate ? new Date(s.shipDate).toLocaleDateString() : '—'}
                                </span>
                              </div>
                              {Array.isArray(s?.trackingNumbers) && s.trackingNumbers.length > 0 ? (
                                <div style={{ display: 'grid', gap: 8 }}>
                                  {s.trackingNumbers.map((t: any, i: number) => (
                                    <div key={i} className="row wrap" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                                      <span className="faint small">Numer przesyłki</span>
                                      <code style={{ fontWeight: 540 }}>{t?.masterTracking || t?.leg1Tracking || t?.leg2Tracking || '—'}</code>
                                      {t?.leg1TrackingURL && (
                                        <a href={t.leg1TrackingURL} target="_blank" rel="noreferrer" className="row gap-2" style={{ fontSize: 13, fontWeight: 540 }}>
                                          Śledź {ExtIcon}
                                        </a>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="muted small">Brak danych o przesyłce.</div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="muted">Brak wysyłek.</div>
                      )}
                    </div>
                  )}

                  {/* Documents */}
                  {(order || docs) && (
                    <div className="panel">
                      <div className="h3" style={{ marginBottom: 12 }}>Dokumenty finansowe</div>

                      {isTest && (
                        <div className="banner banner-info" style={{ marginBottom: 14 }}>
                          <span className="ic">{InfoIcon}</span>
                          <span>
                            Tryb testowy: TI wymaga stałego <code>financialDocumentNumber = {TEST_DOC_ID}</code> do pobrania PDF.{' '}
                            <a
                              href={`/api/ti-order/${encodeURIComponent(orderId.trim())}/documents/${TEST_DOC_ID}`}
                              target="_blank"
                              rel="noreferrer"
                              style={{ fontWeight: 640 }}
                            >
                              Pobierz PDF (testowy)
                            </a>
                          </span>
                        </div>
                      )}

                      {docRows.length > 0 ? (
                        <div className="table-wrap">
                          <table className="table">
                            <thead>
                              <tr>
                                <th>Typ</th>
                                <th>Numer</th>
                                <th>Data</th>
                                <th style={{ textAlign: 'right' }}>Kwota</th>
                                <th />
                              </tr>
                            </thead>
                            <tbody>
                              {docRows.map((row, i) => (
                                <tr key={i}>
                                  <td>{row.type || '—'}</td>
                                  <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 540 }}>{row.number || '—'}</td>
                                  <td className="muted">{row.date ? new Date(row.date).toLocaleDateString() : '—'}</td>
                                  <td className="tnum" style={{ textAlign: 'right' }}>{row.amount ?? '—'}</td>
                                  <td style={{ textAlign: 'right' }}>
                                    {row.docId ? (
                                      <a
                                        href={`/api/ti-order/${encodeURIComponent(orderId.trim())}/documents/${encodeURIComponent(row.docId)}`}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="row gap-2"
                                        style={{ fontSize: 13, fontWeight: 540 }}
                                      >
                                        PDF {ExtIcon}
                                      </a>
                                    ) : (
                                      <span className="faint">—</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className="muted">
                          Brak dokumentów.{isTest ? ' W trybie testowym użyj powyższego linku pobierania PDF.' : ''}
                        </div>
                      )}
                    </div>
                  )}

                  {/* FOOTER */}
                  <div className="row spread" style={{ gap: 10, alignItems: 'center' }}>
                    <span className="faint small">Naciśnij <span className="kbd">Esc</span> lub kliknij poza panel, aby zamknąć</span>
                    <button type="button" className="btn" onClick={closeOrder} disabled={loading}>
                      Zamknij
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
