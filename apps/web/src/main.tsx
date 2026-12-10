import './index.css';
import { defaultTheme } from '@jornada/shared';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Boot } from './App';
import { initInstallCapture } from './core/pwa';
import { applyThemeVars } from './core/tenant';

// Capture `beforeinstallprompt` before React mounts.
initInstallCapture();

// Neutral tokens for the boot screens when the server did not inject the tenant theme (dev).
if (!getComputedStyle(document.documentElement).getPropertyValue('--jr-bg').trim()) {
  applyThemeVars(defaultTheme);
}

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');

createRoot(container).render(
  <StrictMode>
    <Boot />
  </StrictMode>,
);
