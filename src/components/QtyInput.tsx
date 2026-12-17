'use client';

import React, { useEffect, useState } from 'react';

type QtyInputProps = {
  value: number;
  min?: number;
  onCommit?: (n: number) => void;
  style?: React.CSSProperties;
  title?: string;
};

/**
 * Pole ilości, które nie "walczy" z użytkownikiem:
 * - można wyczyścić pole i swobodnie wpisać nową wartość (np. "5" nie robi się "15"),
 * - wartość jest commitowana na żywo, gdy wpisany numer jest ważny (>= min),
 * - przy utracie fokusa (blur / Enter) wartość jest przycinana do min.
 */
const baseStyle: React.CSSProperties = {
  font: 'inherit',
  color: 'var(--text-1)',
  background: 'var(--surface-2)',
  border: '1px solid var(--line-2)',
  borderRadius: 'var(--r-sm)',
  padding: '8px 11px',
  outline: 'none',
  width: 96,
  textAlign: 'right',
  fontVariantNumeric: 'tabular-nums',
  transition: 'border-color .15s ease, box-shadow .15s ease, background .15s ease',
};

export default function QtyInput({ value, min = 1, onCommit, style, title }: QtyInputProps) {
  const [text, setText] = useState(String(value));

  // zsynchronizuj z zewnętrznymi zmianami (np. po załadowaniu nowego produktu)
  useEffect(() => {
    setText(String(value));
  }, [value]);

  return (
    <input
      type="number"
      min={min}
      inputMode="numeric"
      value={text}
      title={title}
      onChange={(e) => {
        setText(e.target.value);
        const n = parseInt(e.target.value, 10);
        if (!Number.isNaN(n) && n >= min) onCommit?.(n);
      }}
      onBlur={() => {
        const n = Math.max(min, parseInt(text, 10) || min);
        setText(String(n));
        onCommit?.(n);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      onFocus={(e) => {
        e.currentTarget.style.borderColor = 'var(--accent)';
        e.currentTarget.style.boxShadow = '0 0 0 3px var(--accent-ring)';
        e.currentTarget.style.background = 'var(--surface-3)';
      }}
      onKeyUp={(e) => {
        if (!e.currentTarget.matches(':focus')) {
          e.currentTarget.style.borderColor = 'var(--line-2)';
          e.currentTarget.style.boxShadow = 'none';
          e.currentTarget.style.background = 'var(--surface-2)';
        }
      }}
      style={{ ...baseStyle, ...style }}
    />
  );
}
