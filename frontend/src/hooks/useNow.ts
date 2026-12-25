/**
 * useNow: the current time, re-rendered every `intervalMs` (default 1s).
 * Used for countdowns such as approval expiry and "checked 2 min ago".
 */
import { useEffect, useState } from 'react';

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);

  return now;
}
