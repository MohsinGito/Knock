import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { boot } from './lib/knock';
import './styles/globals.css';

void boot();

// Files dragged anywhere but onto a computer show "not here" and do nothing (rather than the window opening them).
for (const type of ['dragover', 'drop'] as const)
  window.addEventListener(type, (e) => {
    if (e.defaultPrevented) return; // a computer took it
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
  });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
