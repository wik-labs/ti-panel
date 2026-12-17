import Link from 'next/link';

const IconBox = ({ children }: { children: React.ReactNode }) => (
  <span
    style={{
      width: 42,
      height: 42,
      borderRadius: 12,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'var(--accent-soft)',
      color: 'var(--accent)',
      border: '1px solid rgba(47,107,255,0.18)',
      flex: '0 0 auto',
    }}
  >
    {children}
  </span>
);

function Card({
  title,
  desc,
  href,
  icon,
  badge,
}: {
  title: string;
  desc: string;
  href: string;
  icon: React.ReactNode;
  badge?: { label: string; live?: boolean };
}) {
  return (
    <Link
      href={href}
      className="card card-interactive"
      style={{
        textDecoration: 'none',
        color: 'var(--text-1)',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      <div className="row spread">
        <IconBox>{icon}</IconBox>
        {badge && (
          <span className={'badge ' + (badge.live ? 'badge-live' : 'badge-accent')}>
            {badge.live && <span className="dot" />}
            {badge.label}
          </span>
        )}
      </div>
      <div>
        <div className="h2" style={{ marginBottom: 5 }}>{title}</div>
        <p className="lead" style={{ fontSize: 13.5, marginBottom: 0 }}>{desc}</p>
      </div>
      <span className="row gap-2" style={{ color: 'var(--accent)', fontSize: 13.5, fontWeight: 560, marginTop: 2 }}>
        Otwórz
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="5" y1="12" x2="19" y2="12" />
          <polyline points="12 5 19 12 12 19" />
        </svg>
      </span>
    </Link>
  );
}

export default function HomePage() {
  const MODE = (process.env.NEXT_PUBLIC_TI_ORDER_MODE || process.env.TI_ORDER_MODE || 'test')
    .toString()
    .toUpperCase();
  const isProd = MODE === 'PROD' || MODE === 'LIVE';

  return (
    <div>
      {/* Hero */}
      <div style={{ marginBottom: 30, maxWidth: 640 }}>
        <div className="kicker" style={{ marginBottom: 10 }}>Konsola Store API</div>
        <h1 className="h1" style={{ fontSize: 34, marginBottom: 12 }}>
          Wszystko, czego potrzebujesz do zakupów w TI, w jednym miejscu.
        </h1>
        <p className="lead" style={{ fontSize: 15.5 }}>
          Szukaj części, sprawdzaj dostępność i progi cenowe, składasz zamówienie i śledzisz je krok po kroku —
          wraz z wysyłką, fakturami i dokumentami.
        </p>
      </div>

      {/* Feature grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: 16,
        }}
      >
        <Card
          title="Stany i cenniki"
          desc="Sprawdź dostępność i progi cenowe dowolnej części TI. Dodawaj pozycje bezpośrednio do zamówienia."
          href="/tools/inventory"
          icon={
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 8 12 3 3 8v8l9 5 9-5V8Z" />
              <path d="M3 8l9 5 9-5" />
              <path d="M12 13v8" />
            </svg>
          }
        />
        <Card
          title="Zamówienie"
          desc={isProd ? 'Złóż realne zamówienie przez Store API — utwórz, potem odczytaj.' : 'Złóż zamówienie testowe przez Store API — utwórz, potem odczytaj.'}
          href="/tools/order"
          badge={{ label: isProd ? 'LIVE' : 'TEST', live: isProd }}
          icon={
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
              <path d="M3 6h18" />
              <path d="M16 10a4 4 0 0 1-8 0" />
            </svg>
          }
        />
        <Card
          title="Historia i śledzenie"
          desc="Otwórz ponownie dowolne zamówienie, śledź wysyłki (ASN) i pobieraj dokumenty finansowe w PDF."
          href="/tools/history"
          icon={
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 3v5h5" />
              <path d="M3.05 13A9 9 0 1 0 6 5.3L3 8" />
              <path d="M12 7v5l4 2" />
            </svg>
          }
        />
      </div>
    </div>
  );
}
