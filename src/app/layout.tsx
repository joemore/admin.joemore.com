import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import { environmentFavicon } from "@/lib/favicon";
import "./globals.css";

const sans = localFont({
  src: "../../node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2",
  weight: "100 900",
  variable: "--font-geist-sans",
  display: "swap",
});
const mono = localFont({
  src: "../../node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
  weight: "100 900",
  variable: "--font-geist-mono",
  display: "swap",
});

const metadata: Metadata = {
  title: { default: "joemore.com · Admin", template: "%s · joemore.com Admin" },
  description: "The private administration workspace for joemore.com.",
  robots: { index: false, follow: false, nocache: true },
};

export async function generateMetadata(): Promise<Metadata> {
  const request = await headers();
  const host = request.get("x-forwarded-host") ?? request.get("host") ?? "";
  const url = environmentFavicon(host, process.env.NODE_ENV === "development");
  // Leave production's file-based icon.svg to Next.js.
  if (!url) return metadata;
  return { ...metadata, icons: { icon: { url, type: "image/svg+xml", sizes: "any" } } };
}

export const viewport: Viewport = {
  themeColor: "#0d1018",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`dark ${sans.variable} ${mono.variable}`}>
      <body>
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
