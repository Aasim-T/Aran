import localFont from 'next/font/local';
import './drone/drone.css';

const bricolageGrotesque = localFont({
  src: [
    { path: './fonts/BricolageGrotesque-Regular.woff2', weight: '400', style: 'normal' },
    { path: './fonts/BricolageGrotesque-Medium.woff2', weight: '500', style: 'normal' },
    { path: './fonts/BricolageGrotesque-SemiBold.woff2', weight: '600', style: 'normal' },
    { path: './fonts/BricolageGrotesque-Bold.woff2', weight: '700', style: 'normal' },
    { path: './fonts/BricolageGrotesque-ExtraBold.woff2', weight: '800', style: 'normal' },
  ],
  variable: '--font-display',
  display: 'swap',
  fallback: ['system-ui', 'sans-serif'],
});

const b612 = localFont({
  src: [
    { path: './fonts/B612-Regular.woff2', weight: '400', style: 'normal' },
    { path: './fonts/B612-Bold.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-sans',
  display: 'swap',
  fallback: ['system-ui', '-apple-system', 'sans-serif'],
});

const b612Mono = localFont({
  src: [
    { path: './fonts/B612Mono-Regular.woff2', weight: '400', style: 'normal' },
    { path: './fonts/B612Mono-Bold.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-mono',
  display: 'swap',
  fallback: ['ui-monospace', 'Consolas', 'monospace'],
});

export const metadata = {
  title: 'Aran | Verifiable Flight Recorder',
  description:
    'Every flight. Verifiable. Autonomous drone delivery digital twin, computer vision evidence inspection, and cross-chain flight verification.',
};

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      className={`${bricolageGrotesque.variable} ${b612.variable} ${b612Mono.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
