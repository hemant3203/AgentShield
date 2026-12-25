/**
 * Browser entry point: mounts the React tree into #root and loads the
 * Tailwind stylesheet. StrictMode double-invokes effects in development,
 * which helps us catch polling hooks that forget to clean up.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('index.html is missing the #root element');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
