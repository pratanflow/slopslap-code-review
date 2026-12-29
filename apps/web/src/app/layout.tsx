import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { Geist, Geist_Mono } from "next/font/google";
import { APPLY_SAVED_THEME } from "@/lib/theme";
import { cn } from "@/lib/utils";

const geist = Geist({subsets:['latin'],variable:'--font-sans'});
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono' });

export const metadata: Metadata = {
  title: 'Slopslap',
  description: 'Evidence-backed pull request reviews.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The script below may change the class before React starts.
    <html lang="en" suppressHydrationWarning className={cn("dark font-sans", geist.variable, geistMono.variable)}>
      <body className="min-h-dvh text-zinc-900">
        <script dangerouslySetInnerHTML={{ __html: APPLY_SAVED_THEME }} />
        {children}
      </body>
    </html>
  );
}
