/**
 * useTheme: the dashboard's colour theme (light / dark / follow the system).
 *
 *   const { preference, resolved, setPreference } = useTheme();
 *   setPreference('dark');   // 'light' | 'dark' | 'system'
 *
 * - `preference` is what the user picked; the default is 'system', which
 *   follows the OS setting (`prefers-color-scheme`) and updates live when the
 *   OS switches (e.g. automatic dark mode at sunset).
 * - `resolved` is the theme actually shown: 'light' or 'dark'.
 * - The choice is remembered in localStorage under `agentshield.theme`, and
 *   other open tabs follow it through the `storage` event.
 *
 * Applying a theme = toggling the `dark` class on <html> (the colour classes
 * read CSS variables that switch on that class, see src/index.css) and
 * setting `color-scheme` so native controls and scrollbars match.
 *
 * public/theme-init.js applies the same rules before React loads (no white
 * flash); keep the two in step. The state lives in this module, not in a
 * component, so every component using the hook sees the same theme.
 */
import { useSyncExternalStore } from 'react';
import { logger } from '../lib/logger';
import { onMediaQueryChange } from '../lib/mediaQuery';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'agentshield.theme';

const DARK_QUERY = '(prefers-color-scheme: dark)';

function parsePreference(value: string | null): ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system' ? value : 'system';
}

function readStored(): ThemePreference {
  try {
    return parsePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    // localStorage can throw in privacy modes; follow the system setting.
    return 'system';
  }
}

function writeStored(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch (error) {
    // Not fatal: the theme still applies until the page is reloaded.
    logger.warn('Could not remember the colour theme', error);
  }
}

// ---- Module-level store ------------------------------------------------------

const systemQuery: MediaQueryList | null =
  typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null;

let preference: ThemePreference = readStored();
let resolved: ResolvedTheme = resolve(preference);
const listeners = new Set<() => void>();

function resolve(pref: ThemePreference): ResolvedTheme {
  if (pref === 'system') return systemQuery?.matches ? 'dark' : 'light';
  return pref;
}

/** Re-resolve, update <html>, and notify subscribed components. */
function apply(): void {
  resolved = resolve(preference);
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  listeners.forEach((listener) => listener());
}

// The OS switched between light and dark: only matters when following it.
// (Through the helper: old Safari has no MediaQueryList.addEventListener,
// and throwing here, at import time, would blank the app.)
if (systemQuery) {
  onMediaQueryChange(systemQuery, () => {
    if (preference === 'system') {
      logger.debug(`System colour scheme changed; theme is now ${resolve('system')}`);
      apply();
    }
  });
}

// Another tab changed the theme: follow it so all tabs look the same.
// `key === null` means that tab cleared all of localStorage, which removed
// the stored theme too: re-read it (back to 'system') instead of ignoring it.
window.addEventListener('storage', (event) => {
  if (event.key === THEME_STORAGE_KEY || event.key === null) {
    preference = event.key === null ? readStored() : parsePreference(event.newValue);
    apply();
  }
});

// Normally a no-op (theme-init.js already did this); it also covers the case
// where that script was blocked or failed to load.
apply();

/** Change the theme from anywhere (also used by the hook). */
export function setThemePreference(next: ThemePreference): void {
  preference = next;
  writeStored(next);
  apply();
  logger.debug(`Theme set to ${next} (showing ${resolved})`);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---- Hook ----------------------------------------------------------------------

export function useTheme(): {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (next: ThemePreference) => void;
} {
  const currentPreference = useSyncExternalStore(subscribe, () => preference);
  const currentResolved = useSyncExternalStore(subscribe, () => resolved);
  return { preference: currentPreference, resolved: currentResolved, setPreference: setThemePreference };
}
