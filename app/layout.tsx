import type { Metadata } from "next";
import Script from "next/script";
import { TOOL_NAME, TAGLINE } from "@/config/framelab.config";
import "./globals.css";

export const metadata: Metadata = {
  title: `${TOOL_NAME} — ${TAGLINE}`,
  description:
    "Developer tool for testing iframe embeds, inspecting CSP headers, and debugging frame-ancestors directives.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className="antialiased">
        <Script src="/theme-init.js" strategy="beforeInteractive" />
        {children}
      </body>
    </html>
  );
}
