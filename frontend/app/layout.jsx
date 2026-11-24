import '@fontsource-variable/manrope';
import '@fontsource/cormorant-garamond/latin-400-italic.css';
import './dashboard.css';

export const metadata = {
  title: 'AEGIS | Security console',
  description: 'Monitor vault health, risk signals, and automated defenses.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

