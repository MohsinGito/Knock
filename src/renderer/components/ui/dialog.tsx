import * as D from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type * as React from 'react';
import { cn } from '@/lib/utils';

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  className,
  children,
  title,
  description,
  wide,
  ...props
}: React.ComponentProps<typeof D.Content> & { title: React.ReactNode; description?: React.ReactNode; wide?: boolean }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] animate-in" />
      <D.Content
        className={cn(
          'fixed left-1/2 top-[12vh] z-50 -translate-x-1/2 w-[calc(100vw-32px)] max-h-[76vh] flex flex-col rounded-lg border border-line-2 bg-surface shadow-2xl shadow-black/50 animate-in outline-none',
          wide ? 'max-w-3xl' : 'max-w-lg',
          className,
        )}
        onOpenAutoFocus={(e) => {
          // Start in the first field, not on the close button.
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('input:not([type=hidden]), textarea, select')?.focus();
        }}
        {...props}
      >
        <div className="flex items-start gap-3 px-5 pt-4 pb-3">
          <div className="flex-1 min-w-0">
            <D.Title className="text-[15px] font-semibold">{title}</D.Title>
            {description ? (
              <D.Description className="mt-1 text-[12.5px] text-muted">{description}</D.Description>
            ) : (
              <D.Description className="sr-only">{String(title)}</D.Description>
            )}
          </div>
          <D.Close className="rounded p-1 text-muted hover:text-fg hover:bg-surface-2" aria-label="Close">
            <X className="size-4" />
          </D.Close>
        </div>
        {children}
      </D.Content>
    </D.Portal>
  );
}

export const DialogBody = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div className={cn('px-5 pb-4 overflow-y-auto flex flex-col gap-4', className)} {...props} />
);

export const DialogFooter = ({ className, ...props }: React.ComponentProps<'div'>) => (
  <div className={cn('flex items-center gap-2 px-5 py-3 border-t border-line bg-bg-2/60 rounded-b-lg', className)} {...props} />
);
