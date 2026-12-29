import type { Store } from './store.js';

/** Another request can buy the last item between the read and the write. */
export async function buy(store: Store): Promise<boolean> {
  const left = await store.read();
  if (left < 1) return false;
  await store.write(left - 1);
  return true;
}
