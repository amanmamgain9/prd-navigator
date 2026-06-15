import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PRD Navigator",
  description: "Browse linked PRDs and route scoped changes to local Codex."
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
