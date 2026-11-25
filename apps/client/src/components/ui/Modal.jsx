import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn.js';
import { IconButton } from './IconButton.jsx';

export const overlayClass = 'fixed inset-0 z-40 bg-bg/70 backdrop-blur-[2px] animate-fade-in';

/** Centered dialog. Radix handles focus trapping, Escape and aria roles. */
export function Modal({ open, onOpenChange, title, description, footer, className, children }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 flex -translate-x-1/2 -translate-y-1/2 max-h-[85vh] w-[calc(100vw-2rem)] max-w-lg animate-pop-in flex-col rounded-md border bg-surface',
            className,
          )}
        >
          <header className="flex items-start justify-between gap-3 border-b px-4 py-3">
            <div>
              <Dialog.Title className="text-base font-medium">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="text-sm text-muted">
                  {description}
                </Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">{title}</Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <IconButton label="Close" size="sm">
                <X className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </header>
          <div className="overflow-y-auto p-4">{children}</div>
          {footer && (
            <footer className="flex justify-end gap-2 border-t px-4 py-3">{footer}</footer>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
