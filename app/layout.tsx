import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Hanken_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { getSiteUrl } from "@/lib/site-url";
import { themeInitScript } from "@/lib/theme";

const sans = Hanken_Grotesk({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

const description =
  "Turn any local-business niche into a scored prospect list with ready-to-send outreach — visibility audits, homepage redesign concepts, and booking links, generated for you.";

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl("http://localhost:3300")),
  title: {
    default: "Visibility Studio",
    template: "%s — Visibility Studio",
  },
  description,
  openGraph: {
    type: "website",
    siteName: "Visibility Studio",
    title: "Visibility Studio",
    description,
  },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${sans.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <ClerkProvider signInUrl="/login" signUpUrl="/signup">
          {children}
        </ClerkProvider>
      </body>
    </html>
  );
}
