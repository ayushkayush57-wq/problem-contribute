/**
 * Light/dark theme. The tokens for both already exist in styles/index.css (`:root[data-theme='dark']`); until now nothing
 * ever set the attribute, so dark mode could not be reached. The choice is light, dark or "system" (follow the device),
 * stored per browser, and applied before first paint by initTheme().
 */
export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = 'fin_theme';

const read = (): ThemeChoice => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
};
const systemDark = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
export const resolved = (c: ThemeChoice = read()): 'light' | 'dark' =>
  c === 'system' ? (systemDark() ? 'dark' : 'light') : c;

/** Pages designed light-only (the marketing pages) pin the light theme while they are shown. */
let pinnedLight = false;
export function pinLight(on: boolean): void {
  pinnedLight = on;
  apply();
}

export function apply(c: ThemeChoice = read()): void {
  const t = pinnedLight ? 'light' : resolved(c);
  document.documentElement.setAttribute('data-theme', t);
  document.documentElement.style.colorScheme = t;
}

export function setTheme(c: ThemeChoice): void {
  try {
    if (c === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, c);
  } catch {
    /* storage blocked: the choice lasts for this page view only */
  }
  apply(c);
  listeners.forEach((l) => l());
}

const listeners = new Set<() => void>();
export const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const current = (): 'light' | 'dark' => resolved();

export function initTheme(): void {
  apply();
  // follow the device while the choice is "system"
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (read() === 'system') {
      apply();
      listeners.forEach((l) => l());
    }
  });
}
