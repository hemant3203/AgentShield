/// <reference types="vite/client" />

// Typed access to the environment variables the dashboard reads.
interface ImportMetaEnv {
  /** Backend address used by the dev-server proxy (vite.config.ts only). */
  readonly VITE_API_PROXY_TARGET?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
