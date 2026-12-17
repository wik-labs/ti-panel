import { NextResponse } from 'next/server';
import { getAccessToken } from '@/lib/ti-oauth';
import { isTestMode } from '@/lib/order-mode';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function GET(req: Request, { params }: { params: Promise<{ orderId: string; docId: string }> }) {
  const { orderId, docId: rawDocId } = await params;
  const urlObj = new URL(req.url);
  // Mocki tylko poza produkcją (poprzednio ?mock=1 działał wszędzie).
  const wantMock = urlObj.searchParams.get('mock') === '1';
  const useMocks =
    (wantMock || process.env.USE_TTI_MOCKS === 'true') &&
    process.env.NODE_ENV !== 'production';
  // docId trafia do nagłówka Content-Disposition – zneutralizuj znakowe wstrzyknięcia
  const safeName = String(rawDocId || 'document').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);

  if (useMocks) {
    try {
      const fp = path.join(process.cwd(), 'public', 'mock-invoice.pdf');
      const buf = await fs.readFile(fp);
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `inline; filename="mock-invoice.pdf"`,
          'Cache-Control': 'no-store'
        }
      });
    } catch {
      return NextResponse.json({ ok: false, error: 'mock-invoice.pdf not found in /public' }, { status: 404 });
    }
  }

  try {
    const token = await getAccessToken();
    if (!token) return NextResponse.json({ ok: false, error: 'No TI access token' }, { status: 500 });

    const base = (process.env.TI_FIN_BASE || '').replace(/\/+$/, '');
    if (!base) return NextResponse.json({ ok: false, error: 'Missing TI_FIN_BASE' }, { status: 500 });

    const isTest = isTestMode();
    const docId = isTest ? '5999999999' : rawDocId;
    // Ścieżka zgodna ze specyfikacją (specs/financial-document-retrieve-api.yaml):
    // /store/orders/{orderNumber}/financial-documents/{financialDocumentNumber}[/test]
    const url = `${base}/store/orders/${encodeURIComponent(orderId)}/financial-documents/${encodeURIComponent(docId)}${isTest ? '/test' : ''}`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json, application/pdf' },
      cache: 'no-store'
    });

    if (!res.ok) {
      const text = await res.text();
      return NextResponse.json({ ok: false, status: res.status, error: text || 'Doc download failed', url }, { status: res.status });
    }

    const pdfHeaders = {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${safeName}.pdf"`,
      'Cache-Control': 'no-store'
    };

    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (ctype.includes('application/pdf')) {
      // Surowy PDF – przepuść bajty 1:1
      const buf = Buffer.from(await res.arrayBuffer());
      return new Response(new Uint8Array(buf), { status: 200, headers: pdfHeaders });
    }

    // TI zwraca JSON: { documents: [{ documentPDF: "<base64>" }] } – zdekoduj i serwuj jako PDF
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    const b64 = json?.documents?.[0]?.documentPDF;
    if (typeof b64 === 'string' && b64.length > 0) {
      const buf = Buffer.from(b64, 'base64');
      return new Response(new Uint8Array(buf), { status: 200, headers: pdfHeaders });
    }

    return NextResponse.json(
      { ok: false, status: 502, error: json ?? 'TI response without documentPDF', url },
      { status: 502 }
    );
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message ?? 'Doc stream failed' }, { status: 500 });
  }
}
