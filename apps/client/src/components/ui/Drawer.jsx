import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn.js';
import { IconButton } from './IconButton.jsx';
import { overlayClass } from './Modal.jsx';

const sides = {
  right: 'inset-y-0 right-0 w-[min(28rem,100vw)] border-l animate-slide-in-right',
  left: 'inset-y-0 left-0 w-[min(28rem,100vw)] border-r animate-slide-in-left',
  bottom: 'inset-x-0 bottom-0 max-h-[85vh] border-t animate-slide-in-bottom',
};

/** Edge-anchored panel (machine inspector, filters). Same a11y behaviour as Modal. */
export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  side = 'right',
  className,
  children,
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content
          className={cn('fixed z-50 flex flex-col bg-surface', sides[side], className)}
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
          <div className="flex-1 overflow-y-auto p-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
