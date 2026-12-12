import type { Metadata, Viewport } from 'next';
import { Bodoni_Moda, DM_Mono, DM_Serif_Display, Jost } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

// The design's three families (README §4) and the logo's wordmark face; served from this site.
const bodoni = Bodoni_Moda({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  axes: ['opsz'],
  variable: '--next-bodoni',
  display: 'swap',
});
const jost = Jost({ subsets: ['latin'], variable: '--next-jost', display: 'swap' });
const mono = DM_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--next-dm-mono',
  display: 'swap',
});
const serif = DM_Serif_Display({
  subsets: ['latin'],
  weight: '400',
  variable: '--next-dm-serif',
  display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'Kalakar', template: '%s · Kalakar' },
  description:
    'Handmade objects from India’s craft traditions, each with its maker and its verified history.',
  icons: { icon: '/favicon.svg' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#F5F0E7' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en-IN"
      className={`${bodoni.variable} ${jost.variable} ${mono.variable} ${serif.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
