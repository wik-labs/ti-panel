// src/app/api/ti-inventory/bulk/route.ts
import { NextResponse } from 'next/server';

export async function POST(req: Request) {
  try {
    const { parts, ccy = 'USD' } = await req.json() as { parts: string[]; ccy?: string };
    if (!Array.isArray(parts) || parts.length === 0) {
      return NextResponse.json({ ok:false, error:'Provide parts: string[]' }, { status:400 });
    }

    // Bezpieczny względem BASE_PATH: budujemy URL bezwzględny z requestu,
    // bo w Node relative fetch() zrzuci błąd (invalid URL).
    const origin = new URL(req.url).origin;
    const ccySafe = encodeURIComponent(String(ccy).slice(0, 8));
    const results: Record<string, any> = {};
    for (const pn of parts) {
      const r = await fetch(`${origin}/api/ti-inventory/part?pn=${encodeURIComponent(pn)}&ccy=${ccySafe}`);
      results[pn] = await r.json();
    }
    return NextResponse.json({ ok:true, results });
  } catch (e:any) {
    return NextResponse.json({ ok:false, error:e?.message ?? 'Unknown' }, { status:500 });
  }
}
