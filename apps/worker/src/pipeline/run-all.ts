import { TransientInferenceError } from '../inference/inference-client.js';

/**
 * Do the work for every item, a few at a time. A transient failure does not stop the others and is returned.
 * Any other error is thrown once the running work has ended.
 */
export async function runAll<T>(
  items: T[],
  concurrency: number,
  signal: AbortSignal,
  work: (item: T) => Promise<TransientInferenceError[]>,
): Promise<TransientInferenceError[]> {
  const failures: TransientInferenceError[] = [];
  for (let start = 0; start < items.length; start += concurrency) {
    signal.throwIfAborted();
    const results = await Promise.allSettled(items.slice(start, start + concurrency).map(work));
    signal.throwIfAborted();
    for (const result of results) {
      if (result.status === 'fulfilled') failures.push(...result.value);
      else if (result.reason instanceof TransientInferenceError) failures.push(result.reason);
      else throw result.reason;
    }
  }
  return failures;
}
