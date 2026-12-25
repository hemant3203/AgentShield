/**
 * Tiny logging wrapper for the dashboard.
 *
 * Every console call in the app goes through here (ESLint forbids console
 * elsewhere) so we have one place to change the format or send errors to a
 * monitoring service later. `debug` only prints in development builds
 * (`import.meta.env.DEV`); `info`, `warn` and `error` always print because
 * they mean something an operator may need to see in the browser console.
 */

const PREFIX = '[agentshield]';

export const logger = {
  debug(message: string, ...details: unknown[]): void {
    if (import.meta.env.DEV) {
      console.debug(PREFIX, message, ...details);
    }
  },
  info(message: string, ...details: unknown[]): void {
    console.info(PREFIX, message, ...details);
  },
  warn(message: string, ...details: unknown[]): void {
    console.warn(PREFIX, message, ...details);
  },
  error(message: string, ...details: unknown[]): void {
    console.error(PREFIX, message, ...details);
  },
};
