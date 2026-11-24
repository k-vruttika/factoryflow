import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn.js';
import { IconButton } from './IconButton.jsx';

const ToastContext = createContext(null);

const tones = {
  neutral: 'border-border',
  good: 'border-good',
  alert: 'border-bottleneck',
};

function ToastItem({ toast, onDismiss }) {
  useEffect(() => {
    if (!toast.duration) return undefined;
    const timer = setTimeout(() => onDismiss(toast.id), toast.duration);
    return () => clearTimeout(timer);
  }, [toast, onDismiss]);

  return (
    <li
      role={toast.tone === 'alert' ? 'alert' : 'status'}
      className={cn(
        'flex animate-toast-in items-start gap-3 rounded-md border bg-surface p-3',
        tones[toast.tone],
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{toast.title}</p>
        {toast.description && <p className="text-sm text-muted">{toast.description}</p>}
      </div>
      <IconButton label="Dismiss notification" size="sm" onClick={() => onDismiss(toast.id)}>
        <X className="h-4 w-4" aria-hidden="true" />
      </IconButton>
    </li>
  );
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id) => setToasts((all) => all.filter((t) => t.id !== id)), []);

  const toast = useCallback(({ title, description, tone = 'neutral', duration = 5000 }) => {
    const id = ++nextId.current;
    setToasts((all) => [...all, { id, title, description, tone, duration }]);
    return id;
  }, []);

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ol
        aria-label="Notifications"
        className="fixed bottom-4 right-4 z-[60] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
      >
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </ol>
    </ToastContext.Provider>
  );
}

/** Returns { toast({ title, description?, tone?: 'neutral'|'good'|'alert', duration? }), dismiss(id) }. */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
