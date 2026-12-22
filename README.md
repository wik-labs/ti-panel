This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Security: required environment variables

The app **fails closed** if these are missing — login and all protected routes return `503 Server misconfigured`:

| Variable | Purpose |
| --- | --- |
| `APP_USERNAME` / `APP_PASSWORD` | Panel login credentials (set strong values in production) |
| `APP_SESSION_SECRET` | HMAC key for session tokens — use a long random value (e.g. `openssl rand -hex 32`) |
| `TI_CLIENT_ID` / `TI_CLIENT_SECRET` | TI OAuth client credentials (server-side only, never `NEXT_PUBLIC_`) |
| `TI_ORDER_MODE` | `test` (default) or `live` — authoritative server-side; the UI cannot override it |

Optional overrides (sane defaults are used when unset):

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_TI_STORE_BASE` | `https://transact.ti.com` | TI store API base (inventory, products, orders) |
| `TI_ASN_BASE` | `{store base}/v2` | Base for ASN (advanced ship notice) endpoints |
| `TI_FIN_BASE` | `{store base}/v2` | Base for financial document endpoints |
| `TI_REGION_CODE` | `PL` | Default shipping region for the live delivery-cost quote (TI ISO region code, e.g. `US`) |

Other notes:

- Login is rate-limited (10 attempts / 15 min / IP).
- Mock endpoints (`?mock=1`, `USE_TTI_MOCKS`) are disabled in production automatically.
- Keep `npm audit` clean after dependency updates (currently 0 vulnerabilities).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
