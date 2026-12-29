import { useCallback, useEffect, useRef, useState } from 'react';
import { poll } from '@/lib/polling';
import { AccessError } from '@/lib/request';

interface Polled<T> {
  /** undefined means that it has not loaded, or that the user may no longer see it. */
  data?: T;
  error?: unknown;
}

/** Load data and keep it fresh while the page is visible. The functions must stay the same between renders. */
export function usePolled<T>(load: () => Promise<T>, isActive: (data: T) => boolean, idleMs?: number | ((data: T) => number)) {
  const [state, setState] = useState<Polled<T>>({});
  const polling = useRef<ReturnType<typeof poll<T>>>(undefined);

  useEffect(() => {
    setState({});
    const current = poll<T>({
      load,
      isActive,
      idleMs,
      onData: (data) => setState({ data }),
      // Remove everything once access ends. After other failures, the last data stays with a warning.
      onError: (error) => setState(({ data }) => (error instanceof AccessError ? { error } : { data, error })),
    });
    polling.current = current;
    const update = () => current.setPaused(document.hidden);
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      current.stop();
    };
  }, [load, isActive, idleMs]);

  return { ...state, refresh: useCallback(() => polling.current?.refresh(), []) };
}
