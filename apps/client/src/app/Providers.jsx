import { Provider } from 'react-redux';
import { ToastProvider, TooltipProvider } from '../components/ui';
import { useThemeSync } from '../lib/useThemeSync.js';

function ThemeSync({ children }) {
  useThemeSync();
  return children;
}

/** Everything the app and its tests need above the router: store, theme sync, tooltips, toasts. */
export default function Providers({ store, children }) {
  return (
    <Provider store={store}>
      <ThemeSync>
        <TooltipProvider>
          <ToastProvider>{children}</ToastProvider>
        </TooltipProvider>
      </ThemeSync>
    </Provider>
  );
}
