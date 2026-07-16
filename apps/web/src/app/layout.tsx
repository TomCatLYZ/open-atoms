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
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:pl-60 md:peer-checked:pl-16">{children}</div>
      </body>
    </html>
  );
}
