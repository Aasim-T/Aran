import { Geist, IBM_Plex_Mono } from 'next/font/google';
import './drone/drone.css';

const geistSans = Geist({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata = {
  title: 'Aran | Verifiable Flight Recorder',
  description:
    'Every flight. Verifiable. Record simulated autonomous drone deliveries, inspect computer vision evidence, and verify cross-chain flight verdicts.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${ibmPlexMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
