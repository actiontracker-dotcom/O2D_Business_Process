import ThemeProvider from '@/components/theme/ThemeProvider';
import './globals.css';

export const metadata = {
  title: 'O2D Business Process - Inventory & Stock Management',
  description: 'Enterprise inventory and stock management system backed by Google Sheets.',
  icons: {
    icon: '/icon.svg',
    shortcut: '/icon.svg',
    apple: '/icon.svg',
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans antialiased">
        <ThemeProvider>
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
