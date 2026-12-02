import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Virasat · heritage jewellery films",
  description: "An agent that turns a jeweller's own product photos into a checked 30-second film. roadtoycmu",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
