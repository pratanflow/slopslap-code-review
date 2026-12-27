import { AsyncLocalStorage } from 'node:async_hooks';

/** What every log event of one piece of work has in common, so that an operator can connect them (NFR-OBS-001). */
export interface OperationContext {
  /** The HTTP request that started the work, also if a worker does it later. */
  requestId?: string;
  reviewId?: string;
  attempt?: number;
}

const storage = new AsyncLocalStorage<OperationContext>();

/** Add to the context of everything that the work does. */
export function inContext<T>(context: OperationContext, work: () => T): T {
  return storage.run({ ...storage.getStore(), ...context }, work);
}

export function currentContext(): OperationContext {
  return storage.getStore() ?? {};
}
