import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "CRM Migration Validation Workbench", description: "Local-first synthetic contacts migration preflight" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
