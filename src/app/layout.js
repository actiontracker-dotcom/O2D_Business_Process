import './globals.css';

export const metadata = {
  title: 'Inventory & Stock Management',
  description: 'Enterprise inventory and stock management system backed by Google Sheets.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
