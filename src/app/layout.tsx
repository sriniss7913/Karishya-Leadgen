import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { DiscoveryProgressProvider } from "@/components/DiscoveryProgressContext";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "Karishya LeadGen AI | B2B Job-Lead Discovery & Enrichment",
  description:
    "AI-powered B2B hiring signal discovery, consultancy filtering, and HR decision-maker enrichment powered by Gemini Google Search Grounding.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="font-sans min-h-screen bg-slate-50 text-slate-900">
        <DiscoveryProgressProvider>{children}</DiscoveryProgressProvider>
      </body>
    </html>
  );
}
