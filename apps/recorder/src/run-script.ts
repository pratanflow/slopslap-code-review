import { pathToFileURL } from 'node:url';

// The process in which a script without a page runs. It gives the toolkit the same connection as in a page.

let lastId = 0;
const open = new Map<number, PromiseWithResolvers<void>>();
process.on('message', ({ id, error }: { id: number; error?: string }) => {
  if (error === undefined) open.get(id)?.resolve();
  else open.get(id)?.reject(new Error(error));
  open.delete(id);
});
Object.assign(globalThis, {
  __recorder(name: string, value: object) {
    const id = ++lastId;
    const answer = Promise.withResolvers<void>();
    open.set(id, answer);
    process.send!({ id, name, value });
    return answer.promise;
  },
});
await import(pathToFileURL(process.argv[2]!).href);
