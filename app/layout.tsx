import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Fitcheck: one turn, your size in everything',
  description: 'Measure once with one turn in front of your phone, then use your fit at any store that supports Fitcheck.',
};

export const viewport: Viewport = { themeColor: '#f7f7f5', viewportFit: 'cover', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
