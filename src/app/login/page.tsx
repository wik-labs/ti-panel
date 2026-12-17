'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function LoginPage() {
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? 'Logowanie nie powiodło się');
      router.push('/');
    } catch (e: any) {
      setErr(e?.message ?? 'Logowanie nie powiodło się');
    } finally {
      setLoading(false);
    }
  }

  const disabled = loading || !username || !password;

  return (
    <div
      style={{
        minHeight: 'calc(100vh - 49px)',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
      }}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: 384,
          padding: 30,
        }}
      >
        {/* Brand */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, marginBottom: 24 }}>
          <span
            aria-hidden
            style={{
              width: 46,
              height: 46,
              borderRadius: 14,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, #4a82ff, #2f6bff)',
              color: '#fff',
              fontWeight: 800,
              fontSize: 18,
              letterSpacing: '-0.03em',
              boxShadow: '0 6px 18px rgba(29,84,224,.35), inset 0 1px 0 rgba(255,255,255,.3)',
            }}
          >
            TI
          </span>
          <div style={{ textAlign: 'center' }}>
            <h1 className="h1" style={{ fontSize: 21, marginBottom: 3 }}>Witaj ponownie</h1>
            <p className="muted small" style={{ margin: 0 }}>Zaloguj się do swojego panelu TI-Panel</p>
          </div>
        </div>

        <form onSubmit={onSubmit} style={{ display: 'grid', gap: 15 }}>
          <label style={{ display: 'grid', gap: 7 }}>
            <span className="label" style={{ marginBottom: 0 }}>Nazwa użytkownika</span>
            <input
              id="login-username"
              name="username"
              autoComplete="username"
              autoFocus
              value={username}
              onChange={(e) => setU(e.target.value)}
              className="input"
              placeholder="your.username"
            />
          </label>

          <label style={{ display: 'grid', gap: 7 }}>
            <span className="label" style={{ marginBottom: 0 }}>Hasło</span>
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setP(e.target.value)}
              className="input"
              placeholder="••••••••"
            />
          </label>

          {err && (
            <div className="banner banner-error">
              <span className="ic">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
              </span>
              <span>{err}</span>
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={disabled} style={{ marginTop: 4 }}>
            {loading && <span className="spinner" />}
            {loading ? 'Logowanie…' : 'Zaloguj się'}
          </button>
        </form>
      </div>
    </div>
  );
}
