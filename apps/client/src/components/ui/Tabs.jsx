import * as RadixTabs from '@radix-ui/react-tabs';
import { cn } from '../../lib/cn.js';

export const Tabs = RadixTabs.Root;

export function TabsList({ className, ...props }) {
  return (
    <RadixTabs.List className={cn('flex gap-1 overflow-x-auto border-b', className)} {...props} />
  );
}

export function TabsTrigger({ className, ...props }) {
  return (
    <RadixTabs.Trigger
      className={cn(
        '-mb-px whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-sm text-muted transition-colors hover:text-text',
        'data-[state=active]:border-text data-[state=active]:text-text',
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }) {
  return <RadixTabs.Content className={cn('pt-4', className)} {...props} />;
}
