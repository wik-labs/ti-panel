import './globals.css';
import TopBar from './_components/TopBar';

export const metadata = {
  title: 'TI-Panel',
  description: 'A clean, fast console for TI Store API tools — inventory, pricing, orders and history.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <TopBar />
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
