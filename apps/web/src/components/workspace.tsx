'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { usePolled } from '@/hooks/use-polled';
import { fetchOverview, type Overview } from '@/lib/overview';
import { isActive } from '@/lib/reports';
import { fetchUser, type SignedInUser } from '@/lib/session';
import { fetchSetup, isFinished } from '@/lib/setup';

/** Each refresh makes Slopslap check every repository with GitHub, so wait longer while no review runs. */
const IDLE_INTERVAL_MS = 5 * 60_000;
const BUSY_INTERVAL_MS = 60_000;

interface WorkspaceState {
  apiUrl: string;
  /** Undefined while the session check runs, and null if nobody is signed in. */
  user?: SignedInUser | null;
  hasSessionFailed: boolean;
  /** Undefined until it has loaded. */
  overview?: Overview;
  overviewError?: unknown;
  refreshOverview: () => void;
}

export const WorkspaceContext = createContext<WorkspaceState>({ apiUrl: '', hasSessionFailed: false, refreshOverview: () => {} });

export const useWorkspace = () => useContext(WorkspaceContext);

const neverActive = () => false;
const readInterval = (overview: Overview | undefined) =>
  overview?.recentReviews.some(isActive) ? BUSY_INTERVAL_MS : IDLE_INTERVAL_MS;

/** Knows the user and their repositories, so that the sidebar and every page show the same. */
export function Workspace({ apiUrl, children }: { apiUrl: string; children: ReactNode }) {
  const [user, setUser] = useState<SignedInUser | null>();
  const [hasSessionFailed, setHasSessionFailed] = useState(false);
  useEffect(() => {
    async function start() {
      if (isFinished(await fetchSetup(apiUrl))) setUser(await fetchUser(apiUrl));
      else window.location.replace('/setup');
    }
    start().catch(() => {
      setUser(null);
      setHasSessionFailed(true);
    });
  }, [apiUrl]);

  const isSignedIn = Boolean(user);
  const load = useCallback(async () => (isSignedIn ? fetchOverview(apiUrl) : undefined), [apiUrl, isSignedIn]);
  const { data: overview, error: overviewError, refresh } = usePolled(load, neverActive, readInterval);
  const state = useMemo(
    () => ({ apiUrl, user, hasSessionFailed, overview, overviewError, refreshOverview: refresh }),
    [apiUrl, user, hasSessionFailed, overview, overviewError, refresh],
  );
  return (
    <WorkspaceContext value={state}>
      <AppShell>{children}</AppShell>
    </WorkspaceContext>
  );
}
