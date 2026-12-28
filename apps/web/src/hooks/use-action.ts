import { useState } from 'react';
import { describeError } from '@/lib/request';

/** Run one change at a time, and keep the reason if it fails. */
export function useAction() {
  const [state, setState] = useState<{ isBusy: boolean; failure?: string }>({ isBusy: false });
  async function run(action: () => Promise<void>) {
    setState({ isBusy: true });
    try {
      await action();
      setState({ isBusy: false });
    } catch (cause) {
      setState({ isBusy: false, failure: describeError(cause) });
    }
  }
  return { ...state, run: (action: () => Promise<void>) => void run(action) };
}
