type Text = string | (() => string);
interface Options {
  description?: Text;
}

let lastId = 0;

/** Shows the message on the page, and keeps it there, so that people and checks can read it. */
function show(text: Text, { description }: Options = {}): number {
  const id = ++lastId;
  // Code without a page can also use this package.
  if (typeof document === 'undefined') return id;
  const message = document.createElement('div');
  message.setAttribute('role', 'status');
  message.dataset.toast = String(id);
  message.textContent = [text, description].map((part) => (typeof part === 'function' ? part() : part)).filter(Boolean).join('. ');
  const place = document.querySelectorAll('[data-toast]').length;
  message.style.cssText = `position:fixed;right:24px;bottom:${24 + place * 60}px;padding:12px 16px;border-radius:8px;background:#18181b;color:#fff`;
  document.body.append(message);
  return id;
}

function dismiss(id?: number | string): void {
  if (typeof document === 'undefined') return;
  for (const one of document.querySelectorAll<HTMLElement>('[data-toast]')) if (id === undefined || one.dataset.toast === String(id)) one.remove();
}

interface Messages<T> {
  loading?: string;
  success?: string | ((value: T) => string);
  error?: string | ((error: unknown) => string);
}

function promise<T>(work: Promise<T> | (() => Promise<T>), { loading, success, error }: Messages<T>): number {
  const id = loading ? show(loading) : ++lastId;
  const finish = <V>(message: string | ((value: V) => string) | undefined) => (value: V) => {
    dismiss(id);
    if (message) show(typeof message === 'function' ? message(value) : message);
  };
  (typeof work === 'function' ? work() : work).then(finish(success), finish(error));
  return id;
}

export const toast = Object.assign(show, {
  success: show,
  error: show,
  info: show,
  warning: show,
  message: show,
  loading: show,
  promise,
  dismiss,
});
export const Toaster = () => null;
