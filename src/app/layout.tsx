import type { Metadata } from "next";
import "./globals.css";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { themeConfig } from "@/lib/theme/config";

export const metadata: Metadata = {
  title: "Tuma | Communications, made clear",
  description: "A calmer workspace for customer communications.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" data-theme={themeConfig.defaultTheme}><body><ThemeProvider initialTheme={themeConfig.defaultTheme}>{children}</ThemeProvider></body></html>;
}
