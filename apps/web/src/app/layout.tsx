import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SiteHeader } from "@/components/layout/site-header";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Atoms",
  description: "AI application builder platform",
};

// Every route reads the Supabase session (via SiteHeader / middleware), so
// there is no meaningful static shell to prerender. Forcing dynamic
// rendering also means `next build` doesn't fail when Supabase env vars
// aren't configured yet (local dev without a real project).
export const dynamic = "force-dynamic";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex h-dvh flex-col overflow-hidden">
        <SiteHeader />
        {/* Default scroll container for ordinary pages (behaves like normal
            page scroll). Pages that manage their own internal multi-pane
            scrolling (e.g. the workbench) fill this with `h-full
            overflow-hidden` instead, so this outer scroller never activates
            for them. */}
        <div className="flex flex-1 min-h-0 flex-col overflow-y-auto">{children}</div>
      </body>
    </html>
  );
}
