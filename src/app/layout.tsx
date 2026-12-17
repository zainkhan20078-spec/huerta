import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";

// Self-hosted (no build-time fetch from Google Fonts).
export const metadata: Metadata = {
  title: {
    default: "Fruterías",
    template: "%s · Fruterías",
  },
  description: "TPV y gestión de stock para 3 fruterías",
  robots: { index: false, follow: false },
};

// Owner and login screens must stay zoomable (WCAG 1.4.4); only the till turns
// pinch-zoom off, in src/app/pos/layout.tsx.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f4f4f5",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className={`${GeistSans.variable} ${GeistMono.variable} h-full`}>
      <body className="min-h-full bg-canvas text-ink antialiased">{children}</body>
    </html>
  );
}
