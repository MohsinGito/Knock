import * as T from '@radix-ui/react-tabs';
import type * as React from 'react';
import { cn } from '@/lib/utils';

export const Tabs = T.Root;
export const TabsContent = ({ className, ...props }: React.ComponentProps<typeof T.Content>) => (
  <T.Content className={cn('outline-none', className)} {...props} />
);

export const TabsList = ({ className, ...props }: React.ComponentProps<typeof T.List>) => (
  <T.List className={cn('flex items-center gap-0.5 border-b border-line px-2', className)} {...props} />
);

export const TabsTrigger = ({ className, ...props }: React.ComponentProps<typeof T.Trigger>) => (
  <T.Trigger
    className={cn(
      'relative h-8 px-2.5 text-[12.5px] text-muted hover:text-fg data-[state=active]:text-fg inline-flex items-center gap-1.5 [&_svg]:size-3.5',
      'data-[state=active]:after:absolute data-[state=active]:after:inset-x-1 data-[state=active]:after:-bottom-px data-[state=active]:after:h-0.5 data-[state=active]:after:bg-accent',
      className,
    )}
    {...props}
  />
);
