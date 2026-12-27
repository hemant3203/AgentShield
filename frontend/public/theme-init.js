/*
 * theme-init.js: applies the saved colour theme BEFORE the first paint.
 *
 * Loaded from <head> in index.html as a plain, blocking, same-origin script
 * (not inline), so it runs before the body is drawn and still works under a
 * strict `Content-Security-Policy: script-src 'self'` without hashes or
 * 'unsafe-inline'. Without it, a dark-mode user would see a white flash while
 * the React bundle loads.
 *
 * Keep the logic in step with src/hooks/useTheme.ts (same storage key, same
 * values): the hook takes over once React is running.
 *   localStorage['agentshield.theme'] = 'light' | 'dark' | 'system' (default)
 */
(function () {
  var preference = 'system';
  try {
    var stored = window.localStorage.getItem('agentshield.theme');
    if (stored === 'light' || stored === 'dark' || stored === 'system') preference = stored;
  } catch (e) {
    // localStorage can throw in privacy modes: follow the system setting.
  }
  var dark =
    preference === 'dark' ||
    (preference === 'system' && !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
})();
