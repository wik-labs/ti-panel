// src/lib/order-mode.ts
// Unified server-side resolution of the TI order mode (test vs live).
//
// Domyślnie 'test': jeśli żaden z env nie jest ustawiony, NIGDY nie trafiamy
// na live endpointy (poprawia błąd: `(A || B) === 'test'` → false gdy nieustawione).

export function getOrderMode(): string {
  return (process.env.TI_ORDER_MODE || process.env.NEXT_PUBLIC_TI_ORDER_MODE || 'test')
    .toString()
    .toLowerCase();
}

export function isTestMode(): boolean {
  return getOrderMode() === 'test';
}
