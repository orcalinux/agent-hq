import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@/styles/globals.css';
import { TrayPanel } from './desktop/TrayPanel';
import { ErrorBoundary } from './components/shell/ErrorBoundary';
import { OverflowTooltipHost } from './components/ui/OverflowTooltip';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary><TrayPanel /><OverflowTooltipHost /></ErrorBoundary>
  </StrictMode>,
);
