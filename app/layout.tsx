import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CHECKEVERYTHING — Caută. Compară. Alege.",
  description: "Caută în bundleuri de magazine, anunțuri și livrare. Compară ofertele într-un singur loc.",
  icons: { icon: "/check-icon.svg" },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ro">
      <body>{children}</body>
    </html>
  );
}
