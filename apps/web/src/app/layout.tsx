import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Flaky Test Detective",
  description: "Find flaky tests from your CI reports, right in your browser.",
};

// Typed by hand: TypeScript 7 does not pick up Next's generated global LayoutProps (see DECISIONS.md).
export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
