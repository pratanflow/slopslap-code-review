/** Dark unless this browser has chosen light. */
export type Theme = 'dark' | 'light';

const KEY = 'theme';

/** Runs before the first paint, so that the page does not flash in the other theme. */
export const APPLY_SAVED_THEME = `try{if(localStorage.getItem('${KEY}')==='light')document.documentElement.classList.remove('dark')}catch{}`;

export function readTheme(): Theme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

export function saveTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // The browser keeps nothing. The choice then lasts until the page loads again.
  }
}
