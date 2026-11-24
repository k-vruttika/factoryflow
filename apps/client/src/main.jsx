import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// First visit follows the system setting. TODO(Phase 2): persist per user and add a toggle.
const prefersLight = window.matchMedia?.('(prefers-color-scheme: light)').matches;
document.documentElement.dataset.theme = prefersLight ? 'light' : 'dark';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
