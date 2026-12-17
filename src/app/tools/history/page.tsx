'use client';

import { useEffect, useState } from 'react';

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

type AsnData = any;
type DocsList = any;

function fmtMoney(v: number | undefined, ccy: string | undefined) {
  if (v == null) return '—';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: ccy ?? 'USD' }).format(v);
  } catch {
    return `${v.toFixed(2)} ${ccy ?? ''}`.trim();
  }
}

/** ==== Małe komponenty UI ==== */
function SpecField({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div className="panel">
      <div className="label" style={{ marginBottom: 5 }}>{label}</div>
      <div style={{ fontSize: 14.5, fontWeight: 540, color: 'var(--text-1)', wordBreak: 'break-word' }}>{value ?? '—'}</div>
    </div>
  );
}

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

/** ==== Strona ==== */
export default function HistoryPage() {
  const [orderId, setOrderId] = useState('');
  const [loading, setLoading] = useState(false);
  const [order, setOrder] = useState<OrderSummary | null>(null);
  const [asn, setAsn] = useState<AsnData | null>(null);
  const [docs, setDocs] = useState<DocsList | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Spójne z serwerowym domyślnym trybem (src/lib/order-mode.ts): unset → 'test'
  const isTest = (process.env.NEXT_PUBLIC_TI_ORDER_MODE ?? 'test') === 'test';

  async function loadAll() {
    if (!orderId.trim()) return;
    setLoading(true);
    setErr(null);
    setOrder(null);
    setAsn(null);
    setDocs(null);

    const id = orderId.trim();

    try {
      // 1) Order retrieve – używamy istniejącego API z Twojej aplikacji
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

      // zapisz do "recent"
      try {
        const raw = localStorage.getItem('ti-orders-recent');
        const arr: string[] = raw ? JSON.parse(raw) : [];
        if (!arr.includes(id)) {
          arr.unshift(id);
          localStorage.setItem('ti-orders-recent', JSON.stringify(arr.slice(0, 20)));
        }
      } catch {}
    } catch (e: any) {
      setErr(e?.message ?? 'Wczytywanie nie powiodło się');
    } finally {
      setLoading(false);
    }
  }

  // mini „Recent”
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem('ti-orders-recent');
      setRecent(raw ? JSON.parse(raw) : []);
    } catch {}
  }, []);

  const info = order?.orderInfo;
  const total = info?.totalOrderSummary?.orderTotal; // <- poprawna nazwa pola

  return (
    <div>
      {/* Header */}
      <div className="row spread wrap" style={{ marginBottom: 20, gap: 12 }}>
        <div>
          <h1 className="h1" style={{ marginBottom: 4 }}>Historia i śledzenie</h1>
          <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
            Otwórz ponownie dowolne zamówienie, aby zobaczyć jego pozycje, wysyłki (ASN) i dokumenty finansowe.
          </p>
        </div>
      </div>

      {/* Search */}
      <form
        onSubmit={(e) => { e.preventDefault(); loadAll(); }}
        className="row wrap"
        style={{ gap: 10, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}
      >
        <input
          value={orderId}
          onChange={(e) => setOrderId(e.target.value)}
          placeholder="Numer zamówienia — np. T05980912"
          className="input"
          style={{ flex: '1 1 260px', minWidth: 180 }}
        />
        <button type="submit" disabled={loading} className="btn btn-primary" style={{ minWidth: 116 }}>
          {loading && <span className="spinner" />}
          {loading ? 'Wczytywanie…' : 'Wczytaj zamówienie'}
        </button>
      </form>

      {/* Recent */}
      {recent.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <div className="faint small" style={{ marginBottom: 8 }}>Ostatnie</div>
          <div className="row wrap" style={{ gap: 8, flexWrap: 'wrap' }}>
            {recent.map((id) => (
              <button
                key={id}
                onClick={() => setOrderId(id)}
                className="chip"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {id}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Error */}
      {err && (
        <div className="banner banner-error" style={{ marginBottom: 16 }}>
          <span className="ic">{WarnIcon}</span>
          <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{err}</span>
        </div>
      )}

      {/* Summary */}
      {info && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-head" style={{ marginBottom: 16 }}>
            <h3 className="h2">Podsumowanie zamówienia</h3>
            {info.orderStatus && (
              <span className={'badge ' + (String(info.orderStatus).toUpperCase().includes('COMPLETE') || String(info.orderStatus).toUpperCase().includes('SHIPPED') ? 'badge-ok' : 'badge-accent')}>
                {info.orderStatus}
              </span>
            )}
          </div>
          <div className="grid-auto" style={{ marginBottom: 18 }}>
            <SpecField label="Numer zamówienia" value={info.orderNumber ? <code>{info.orderNumber}</code> : undefined} />
            <SpecField label="Data" value={info.orderDate ? new Date(info.orderDate).toLocaleString() : '—'} />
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
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-head" style={{ marginBottom: 14 }}>
            <h3 className="h2">Wysyłki (ASN)</h3>
          </div>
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
      {docs && (
        <div className="card">
          <div className="card-head" style={{ marginBottom: 14 }}>
            <h3 className="h2">Dokumenty finansowe</h3>
          </div>

          {isTest && (
            <div className="banner banner-info" style={{ marginBottom: 14 }}>
              <span className="ic">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="16" x2="12" y2="12" />
                  <line x1="12" y1="8" x2="12.01" y2="8" />
                </svg>
              </span>
              <span>
                Tryb testowy: TI wymaga stałego <code>financialDocumentNumber = 5999999999</code> do pobrania PDF.
              </span>
            </div>
          )}

          {Array.isArray(docs?.documents) && docs.documents.length > 0 ? (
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
                  {docs.documents.map((d: any, i: number) => {
                    const displayNumber = d?.documentNumber || d?.invoiceNumber || d?.id || '—';
                    const calculatedDocId =
                      isTest ? '5999999999' : d?.id || d?.documentNumber || d?.invoiceNumber;
                    return (
                      <tr key={i}>
                        <td>{d?.type || '—'}</td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 540 }}>{displayNumber}</td>
                        <td className="muted">{d?.date ? new Date(d.date).toLocaleDateString() : '—'}</td>
                        <td className="tnum" style={{ textAlign: 'right' }}>{d?.amount ?? '—'}</td>
                        <td style={{ textAlign: 'right' }}>
                          {calculatedDocId ? (
                            <a
                              href={`/api/ti-order/${encodeURIComponent(orderId)}/documents/${encodeURIComponent(calculatedDocId)}`}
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
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="muted">Brak dokumentów.</div>
          )}
        </div>
      )}
    </div>
  );
}
