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
      style={style}
    />
  );
}
