/**
 * Vite configuration for the AgentShield dashboard.
 *
 * In development the dashboard runs on port 5180 and forwards every request
 * under `/api` to the FastAPI backend, stripping the `/api` prefix
 * (`/api/v1/health` -> `http://localhost:8700/v1/health`). The same `/api`
 * prefix is proxied by nginx in Docker, so the app code never needs to know
 * where the backend lives and we avoid CORS entirely.
 */
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  // loadEnv reads .env, .env.local, .env.[mode] from this folder. The empty
  // prefix lets us read VITE_* variables here in Node land as well.
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = env.VITE_API_PROXY_TARGET || 'http://localhost:8700';

  return {
    plugins: [react()],
    server: {
      port: 5180,
      // Fail loudly instead of silently picking another port, so the URL in
      // the README is always the right one.
      strictPort: true,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
      },
    },
    preview: {
      port: 5180,
      strictPort: true,
    },
  };
});
