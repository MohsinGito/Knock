import * as DM from '@radix-ui/react-dropdown-menu';
import * as Sw from '@radix-ui/react-switch';
import * as Tt from '@radix-ui/react-tooltip';
import { Loader2 } from 'lucide-react';
import type * as React from 'react';
import { cn } from '@/lib/utils';

export function Tooltip({
  content,
  children,
  side = 'top',
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  if (!content) return <>{children}</>;
  return (
    <Tt.Root delayDuration={350}>
      <Tt.Trigger asChild>{children}</Tt.Trigger>
      <Tt.Portal>
        <Tt.Content
          side={side}
          sideOffset={6}
          className="z-[60] rounded border border-line-2 bg-surface-3 px-2 py-1 text-[11.5px] text-fg shadow-lg animate-in max-w-xs"
        >
          {content}
        </Tt.Content>
      </Tt.Portal>
    </Tt.Root>
  );
}
export const TooltipProvider = Tt.Provider;

export const Switch = ({ className, ...props }: React.ComponentProps<typeof Sw.Root>) => (
  <Sw.Root
    className={cn(
      'relative h-4.5 w-8 rounded-full bg-surface-3 border border-line transition-colors data-[state=checked]:bg-accent-strong data-[state=checked]:border-accent',
      className,
    )}
    {...props}
  >
    <Sw.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-fg transition-transform data-[state=checked]:translate-x-[15px]" />
  </Sw.Root>
);

export const Menu = DM.Root;
export const MenuTrigger = DM.Trigger;
export const MenuContent = ({ className, ...props }: React.ComponentProps<typeof DM.Content>) => (
  <DM.Portal>
    <DM.Content
      sideOffset={4}
      className={cn('z-[60] min-w-44 rounded-md border border-line-2 bg-surface p-1 shadow-xl shadow-black/40 animate-in', className)}
      {...props}
    />
  </DM.Portal>
);
export const MenuItem = ({ className, ...props }: React.ComponentProps<typeof DM.Item>) => (
  <DM.Item
    className={cn(
      'flex items-center gap-2 rounded px-2 h-7 text-[12.5px] outline-none cursor-default data-[highlighted]:bg-surface-2 data-[disabled]:opacity-40 [&_svg]:size-3.5 [&_svg]:text-muted',
      className,
    )}
    {...props}
  />
);
export const MenuSeparator = () => <DM.Separator className="my-1 h-px bg-line" />;
export const MenuLabel = ({ className, ...props }: React.ComponentProps<typeof DM.Label>) => (
  <DM.Label className={cn('px-2 py-1 text-[11px] text-faint', className)} {...props} />
);

export const Spinner = ({ className }: { className?: string }) => <Loader2 className={cn('size-4 animate-spin text-muted', className)} />;

export const Kbd = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <kbd className={cn('inline-flex h-4.5 items-center rounded border border-line-2 bg-surface-3 px-1 font-mono text-[10px] text-muted', className)}>
    {children}
  </kbd>
);

export const Separator = ({ className, vertical }: { className?: string; vertical?: boolean }) => (
  <div className={cn(vertical ? 'w-px self-stretch' : 'h-px w-full', 'bg-line', className)} />
);

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center text-center gap-2 py-12 px-6', className)}>
      {Icon ? <Icon className="size-8 text-faint mb-1" /> : null}
      <div className="text-[14px] font-medium">{title}</div>
      {children ? <div className="text-[12.5px] text-muted max-w-sm">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export const Card = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div className={cn('rounded-lg border border-line bg-surface', className)} {...props} />
);

export function Section({
  title,
  actions,
  children,
  className,
}: {
  title: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('flex flex-col gap-2', className)}>
      <div className="flex items-center gap-2 min-h-6">
        <h3 className="text-[11.5px] font-semibold uppercase tracking-wide text-faint">{title}</h3>
        <div className="flex-1" />
        {actions}
      </div>
      {children}
    </section>
  );
}

/** A panel's page layout: a header row, then scrolling content. */
export function Page({
  title,
  icon: Icon,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <div className={cn('flex h-full flex-col min-h-0', className)}>
      <header className="flex items-center gap-2 h-11 px-4 border-b border-line shrink-0">
        {Icon ? <Icon className="size-4 text-muted" /> : null}
        <h1 className="text-[14px] font-semibold">{title}</h1>
        <div className="flex-1" />
        <div className="flex items-center gap-1.5">{actions}</div>
      </header>
      <div className={cn('flex-1 min-h-0 overflow-y-auto p-4', bodyClassName)}>{children}</div>
    </div>
  );
}
