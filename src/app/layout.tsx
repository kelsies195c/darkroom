import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Saira_Condensed } from "next/font/google";
import "./globals.css";

const display = Saira_Condensed({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--f-display" });
const ui = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--f-ui" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--f-mono" });

export const metadata: Metadata = {
  title: "Darkroom: ask for a look, get the controls for it",
  description: "A photo editor in the browser. Describe a look; the photo changes and a rack of controls built for that look appears. Your photo never leaves the browser.",
};

export const viewport: Viewport = { themeColor: "#0c0a09", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${ui.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
