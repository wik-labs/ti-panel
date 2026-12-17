'use client';
import Link from 'next/link';
import { useState } from 'react';

interface Variant {
  tiPartNumber: string;
  description?: string;
  // …inne pola
}

const SearchIcon = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);
const WarnIcon = (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);

export default function GenericSearchPage() {
  const [generic, setGeneric] = useState('');
  const [variants, setVariants] = useState<Variant[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const searchGeneric = async () => {
    if (!generic.trim()) return;
    setLoading(true);
    setError(null);
    setVariants([]);

    const res = await fetch('/api/ti-generic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ generic }),
    });

    if (res.status === 429) {
      setError('Osiągnięto limit żądań. Poczekaj do 4 godzin i spróbuj ponownie.');
    } else if (!res.ok) {
      setError('Nie znaleziono wariantów dla tego numeru ogólnego.');
    } else {
      const data = (await res.json()) as Variant[];
      setVariants(data);
    }

    setLoading(false);
  };

  return (
    <div>
      <div style={{ marginBottom: 22, maxWidth: 560 }}>
        <h1 className="h1" style={{ marginBottom: 8 }}>Szukaj po numerze ogólnym</h1>
        <p className="lead" style={{ fontSize: 14.5 }}>
          Wpisz ogólny numer części TI (GPN), aby wyświetlić jego warianty, a następnie otwórz dowolny
          z nich w narzędziu Stanów.
        </p>
      </div>

      <form
        onSubmit={(e) => { e.preventDefault(); searchGeneric(); }}
        className="row wrap"
        style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 18 }}
      >
        <div className="row" style={{ gap: 10, flex: '1 1 320px', minWidth: 200, alignItems: 'center' }}>
          <span className="faint">{SearchIcon}</span>
          <input
            type="text"
            value={generic}
            onChange={(e) => setGeneric(e.target.value)}
            placeholder="Wpisz ogólny numer części — np. SN74HC00"
            className="input"
            style={{ flex: 1 }}
          />
        </div>
        <button onClick={searchGeneric} disabled={loading} className="btn btn-primary" style={{ minWidth: 120 }}>
          {loading && <span className="spinner" />}
          {loading ? 'Wyszukiwanie…' : 'Szukaj'}
        </button>
      </form>

      {error && (
        <div className="banner banner-error" style={{ marginBottom: 16 }}>
          <span className="ic">{WarnIcon}</span>
          <span>{error}</span>
        </div>
      )}

      {variants.length > 0 && (
        <div className="card card-flush">
          <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="h3">Warianty ({variants.length})</span>
            <span className="faint small">kliknij, aby otworzyć w Stanach</span>
          </div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {variants.map((v) => (
              <li key={v.tiPartNumber} style={{ borderBottom: '1px solid var(--line-soft)' }}>
                <Link
                  href={`/tools/inventory?pn=${encodeURIComponent(v.tiPartNumber)}`}
                  className="row spread"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '13px 18px',
                    color: 'var(--text-1)',
                    textDecoration: 'none',
                    transition: 'background .12s ease',
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(47,107,255,0.05)')}
                  onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                >
                  <span style={{ display: 'grid', gap: 2, minWidth: 0 }}>
                    <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 560 }}>{v.tiPartNumber}</span>
                    {v.description && (
                      <span className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 520 }}>
                        {v.description}
                      </span>
                    )}
                  </span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="5" y1="12" x2="19" y2="12" />
                    <polyline points="12 5 19 12 12 19" />
                  </svg>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
