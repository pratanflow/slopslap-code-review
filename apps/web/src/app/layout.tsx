import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { Geist, Geist_Mono } from "next/font/google";
import { cn } from "@/lib/utils";

const geist = Geist({subsets:['latin'],variable:'--font-sans'});
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono' });

export const metadata: Metadata = {
  title: 'Slopslap',
  description: 'Evidence-backed pull request reviews.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={cn("font-sans", geist.variable, geistMono.variable)}>
      <body className="min-h-dvh bg-zinc-50 text-zinc-900">{children}</body>
    </html>
  );
}
