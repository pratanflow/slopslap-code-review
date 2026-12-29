import type { ReactNode } from 'react';
import { connection } from 'next/server';
import { Workspace } from '@/components/workspace';
import { readApiUrl } from '@/lib/api-url';

/** The sidebar and the top bar stay while the user moves between the pages. */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  // Read API_URL when the server runs, not when it is built.
  await connection();
  return <Workspace apiUrl={await readApiUrl()}>{children}</Workspace>;
}
