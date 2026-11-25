import '@fontsource-variable/manrope';
import './drone/drone.css';

export const metadata = {
  title: 'AEGIS | Flight recorder',
  description: 'Record a simulated delivery, inspect signed flight events, and verify published drone evidence.',
};

export default function RootLayout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
