import type { Metadata } from "next";
import { preload } from "react-dom";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./fonts.css";
import "./globals.css";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { site } from "@/lib/site";

// Inter and Fraunces are self-hosted (app/fonts.css, public/fonts/), so a build needs no
// network. As next/font did, the Latin subsets are preloaded; the others load on demand.
const PRELOADED_FONTS = ["/fonts/inter-latin.woff2", "/fonts/fraunces-latin.woff2"];

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: site.brand,
    template: `%s — ${site.brand}`,
  },
  description: site.description,
  alternates: {
    types: {
      "application/rss+xml": [
        { url: "/feed.xml", title: `${site.brand} — RSS` },
      ],
    },
  },
  openGraph: {
    title: site.brand,
    description: site.description,
    type: "website",
    url: site.url,
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  for (const href of PRELOADED_FONTS) preload(href, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  return (
    <html lang="en">
      <body className="bg-bg font-sans text-fg antialiased">
        <div className="flex min-h-screen flex-col">
          <div className="mx-auto w-full max-w-prose px-6 pt-8 sm:pt-10">
            <Header />
          </div>
          <main className="flex-1">{children}</main>
          <div className="mx-auto w-full max-w-prose px-6 pb-8 sm:pb-10">
            <Footer />
          </div>
        </div>
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
