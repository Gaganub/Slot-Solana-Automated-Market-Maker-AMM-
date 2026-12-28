import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Slot AMM — Batch-Clearing AMM · MEV Killer",
  description:
    "Uniform-price batch clearing synchronized with Solana's 400ms slots: orders accumulate per slot, clear in closed form at P* = (R_a + A_in)/(R_b + B_in), cross peer-to-peer, and only net imbalance touches the pool — sandwich attacks and latency sniping become impossible.",
  keywords: ["Solana", "AMM", "MEV", "batch clearing", "DeFi", "uniform price", "LVR"],
  authors: [{ name: "Slot AMM" }],
  icons: {
    icon: "https://z-cdn.chatglm.cn/z-ai/static/logo.svg",
  },
  openGraph: {
    title: "Slot AMM — MEV Killer",
    description: "400ms batch clearing at a single uniform price. Ordering is irrelevant.",
    siteName: "Slot AMM",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        suppressHydrationWarning
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {children}
        <Toaster />
      </body>
    </html>
  );
}
