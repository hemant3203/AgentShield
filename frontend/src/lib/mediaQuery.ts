/**
 * Subscribe to a media query's changes in every browser the dashboard
 * supports.
 *
 * `MediaQueryList.addEventListener` only exists since Safari 14; older
 * Safari has just the deprecated `addListener`. Calling the missing method
 * throws at module load (the theme store subscribes when it is imported),
 * which blanks the whole app, so both callers go through this helper.
 */
export function onMediaQueryChange(query: MediaQueryList, onChange: () => void): () => void {
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }
  // Deprecated, but the only API on Safari < 14.
  query.addListener(onChange);
  return () => query.removeListener(onChange);
}
