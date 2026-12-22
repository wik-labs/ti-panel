'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

export default function TopBar() {
  const pathname = usePathname();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const isAuthedRoute = !pathname?.startsWith('/login');

  const nav = useMemo(
    () => [
      { href: '/tools/inventory', label: 'Szukaj' },
      { href: '/tools/order', label: 'Zamówienie' },
      { href: '/tools/history', label: 'Historia' },
    ],
    []
  );

  async function logout() {
    try {
      setBusy(true);
      await fetch('/api/auth/logout', { method: 'POST' });
      router.replace('/login');
    } finally {
      setBusy(false);
    }
  }

  function isActive(href: string) {
    return pathname === href || pathname?.startsWith(href + '/');
  }

  const mode = (process.env.NEXT_PUBLIC_TI_ORDER_MODE ?? process.env.TI_ORDER_MODE ?? 'test')
    .toString()
    .toUpperCase();
  const isLive = mode === 'PROD' || mode === 'LIVE';

  return (
    <header
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 40,
        background: 'rgba(255,255,255,0.55)',
        backdropFilter: 'blur(20px) saturate(170%)',
        WebkitBackdropFilter: 'blur(20px) saturate(170%)',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <div
        className="row spread wrap"
        style={{
          maxWidth: 'var(--container)',
          margin: '0 auto',
          padding: '11px 22px',
          gap: 12,
        }}
      >
        {/* Brand */}
        <Link href="/" className="row gap-2" style={{ textDecoration: 'none', color: 'var(--text-1)' }}>
          <span
            aria-hidden
            style={{
              width: 26,
              height: 26,
              borderRadius: 8,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, #4a82ff, #2f6bff)',
              color: '#fff',
              fontWeight: 800,
              fontSize: 13,
              boxShadow: '0 1px 3px rgba(29,84,224,.4), inset 0 1px 0 rgba(255,255,255,.3)',
              letterSpacing: '-0.02em',
            }}
          >
            TI
          </span>
          <span style={{ fontWeight: 660, fontSize: 15.5, letterSpacing: '-0.02em' }}>Panel</span>
        </Link>

        {isAuthedRoute && (
          <>
            {/* Nav */}
            <nav
              className="row gap-2"
              style={{
                background: 'var(--surface-inset)',
                border: '1px solid var(--line-soft)',
                borderRadius: 999,
                padding: 4,
              }}
            >
              {nav.map((item) => {
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    style={{
                      textDecoration: 'none',
                      fontSize: 13.5,
                      fontWeight: active ? 600 : 520,
                      color: active ? 'var(--text-1)' : 'var(--text-2)',
                      background: active ? 'var(--surface-3)' : 'transparent',
                      boxShadow: active ? 'var(--shadow-sm)' : 'none',
                      border: '1px solid ' + (active ? 'var(--line)' : 'transparent'),
                      borderRadius: 999,
                      padding: '6px 13px',
                      transition: 'all .15s ease',
                    }}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            {/* Status + actions */}
            <div className="row gap-2">
              <span
                className={'badge ' + (isLive ? 'badge-live' : 'badge-ok')}
                title={isLive ? 'Zamawianie w live sklepie TI' : 'Zamawianie w trybie testowym TI'}
              >
                <span className="dot" />
                {isLive ? 'LIVE' : 'TEST'}
              </span>

              <button className="btn btn-ghost btn-sm" onClick={logout} disabled={busy} title="Wyloguj się">
                {busy ? (
                  <span className="spinner spinner-ghost" />
                ) : (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                )}
                <span className="hide-sm">Wyloguj się</span>
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
}
