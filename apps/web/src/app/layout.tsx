import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { ServiceWorker } from "@/components/service-worker";
import "./globals.css";

export const metadata: Metadata = {
  title: "Flaky Test Detective",
  description: "Find flaky tests from your CI reports, right in your browser.",
  icons: { icon: "/icons/icon.svg", apple: "/icons/icon-192.png" },
};

// --bg of each theme (globals.css), for the browser bar of the installed app.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f2ec" },
    { media: "(prefers-color-scheme: dark)", color: "#101519" },
  ],
};

// Typed by hand: TypeScript 7 does not pick up Next's generated global LayoutProps (see DECISIONS.md).
export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
