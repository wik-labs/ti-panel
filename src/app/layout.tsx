import './globals.css';
import TopBar from './_components/TopBar';

export const metadata = {
  title: 'TI-Panel',
  description: 'Czysty, szybki panel narzędzi TI Store API — stany, cenniki, zamówienia i historia.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pl">
      <body>
        <TopBar />
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
