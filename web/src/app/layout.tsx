import Link from "next/link";
import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { siteUrl } from "@/lib/site";
import { Tour } from "@/components/tour";
import { TEXT_SIZE_SCRIPT } from "@/components/text-size";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const mono = JetBrains_Mono({ variable: "--font-mono-face", subsets: ["latin"] });

// Every page reads live data.
export const dynamic = "force-dynamic";

const DESCRIPTION =
  "Browse every reaction, metabolite and enzyme in human metabolism, see what's still unknown, and help fill the gaps.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: "Pathways · open map of human metabolism", template: "%s · Pathways" },
  description: DESCRIPTION,
  applicationName: "Pathways",
  openGraph: { type: "website", siteName: "Pathways", title: "Pathways · open map of human metabolism", description: DESCRIPTION },
  twitter: { card: "summary", title: "Pathways · open map of human metabolism", description: DESCRIPTION },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable} h-full`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: TEXT_SIZE_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col font-sans">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2"
        >
          Skip to content
        </a>
        <div className="border-b border-line bg-accent-soft/60 px-4 py-1.5 text-center text-xs text-accent-strong">
          Pathways is in beta.{" "}
          <Link className="font-medium underline underline-offset-2" href="/beta">
            Tester guide
          </Link>{" "}
          ·{" "}
          <Link className="font-medium underline underline-offset-2" href="/beta/feedback">
            Send feedback
          </Link>
        </div>
        <SiteHeader />
        <main id="main" className="flex-1">
          {children}
        </main>
        <SiteFooter />
        <Tour />
      </body>
    </html>
  );
}
