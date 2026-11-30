import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { routes } from './app/routes.jsx';
import { createStore } from './store/index.js';
import './styles/index.css';
import { initMonitoring } from './lib/monitoring.js';

initMonitoring();

// The inline script in index.html has already set data-theme; the store reads the same sources.
const store = createStore();
const router = createBrowserRouter(routes);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App store={store} router={router} />
  </StrictMode>,
);
