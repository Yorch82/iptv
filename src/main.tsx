import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/instrument-sans/wght.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/screens.css';
import './styles/catalog.css';
import './styles/player.css';
import './styles/library.css';
import './styles/epg.css';
import App from './App';
import { registerServiceWorker } from './pwa/registerServiceWorker';
import { initTheme } from './state/uiStore';

initTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

registerServiceWorker();

// TEMP DIAG (eliminar tras investigar)
if (import.meta.env.DEV) {
  void import('./debug/liveDiagnostics')
    .then((module) => module.runLiveDiagnostics())
    .catch(() => undefined);
}
