/**
 * usePresenterMode: the Live demo's "Presenter mode" switch, remembered in
 * localStorage so it survives a reload during a talk.
 *
 *   const [presenter, togglePresenter] = usePresenterMode();
 *
 * Only the Live demo reads it; the rest of the dashboard is unaffected.
 */
import { useCallback, useEffect, useState } from 'react';
import { logger } from '../lib/logger';

export const PRESENTER_MODE_STORAGE_KEY = 'agentshield.demo.presenterMode';

function readStored(): boolean {
  try {
    return window.localStorage.getItem(PRESENTER_MODE_STORAGE_KEY) === 'on';
  } catch {
    // localStorage can throw in privacy modes; default to off.
    return false;
  }
}

function writeStored(on: boolean): void {
  try {
    window.localStorage.setItem(PRESENTER_MODE_STORAGE_KEY, on ? 'on' : 'off');
  } catch (error) {
    // Not fatal: the mode still works until the page is reloaded.
    logger.warn('Could not remember presenter mode', error);
  }
}

export function usePresenterMode(): [boolean, () => void] {
  const [on, setOn] = useState(readStored);

  // Persist in an effect, not inside the state updater: updaters must stay
  // pure (React may call them twice in development).
  useEffect(() => {
    writeStored(on);
    logger.debug(`Presenter mode ${on ? 'on' : 'off'}`);
  }, [on]);

  const toggle = useCallback(() => setOn((prev) => !prev), []);

  return [on, toggle];
}
