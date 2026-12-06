import * as RadixTooltip from '@radix-ui/react-tooltip';
import { cn } from '../../lib/cn.js';

/** Mount once near the app root. */
export const TooltipProvider = ({ children }) => (
  <RadixTooltip.Provider delayDuration={300}>{children}</RadixTooltip.Provider>
);

/** Wraps one focusable child. Shows on hover and keyboard focus. */
export function Tooltip({ content, side = 'bottom', className, children }) {
  return (
    <RadixTooltip.Root>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          sideOffset={6}
          className={cn(
            'z-50 animate-fade-in rounded border bg-surface2 px-2 py-1 text-2xs text-text',
            className,
          )}
        >
          {content}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}
