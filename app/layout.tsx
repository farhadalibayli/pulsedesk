/**
 * Root layout: wraps every page with the telemetry provider, the top bar and
 * the sidebar. Only the area to the right of the sidebar changes per page.
 */
import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import "./globals.css";
import { CriticalToast } from "@/components/CriticalToast";
import { Sidebar } from "@/components/Sidebar";
import { TopBar } from "@/components/TopBar";
import { TelemetryProvider } from "@/lib/telemetry/TelemetryProvider";

// Fonts are downloaded at build time and served with the site (no runtime requests).
const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-sans",
});
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
});

export const metadata: Metadata = {
  title: "PulseDesk",
  description: "Real-time anomaly monitor for live casino tables (simulated telemetry).",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable}`}>
      <body className="font-sans">
        <TelemetryProvider>
          {/* Full-height app shell: top bar, then sidebar + scrollable content */}
          <div className="flex h-screen flex-col">
            <TopBar />
            <div className="flex min-h-0 flex-1">
              <Sidebar />
              <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
            </div>
          </div>
          <CriticalToast />
        </TelemetryProvider>
      </body>
    </html>
  );
}
