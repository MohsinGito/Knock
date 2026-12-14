import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import type * as React from 'react';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors select-none disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-3.5 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-surface-2 text-fg border border-line hover:bg-surface-3 hover:border-line-2',
        primary: 'bg-accent-strong text-white border border-accent hover:bg-accent/80',
        /** The one big next step on a device (Connect, Wake & connect…). */
        hero: 'bg-brand-b text-[#06121a] font-semibold border border-brand-b hover:bg-brand-b/85',
        ghost: 'text-muted hover:text-fg hover:bg-surface-2',
        outline: 'border border-line text-fg hover:bg-surface-2',
        danger: 'bg-bad/15 text-bad border border-bad/40 hover:bg-bad/25',
        link: 'text-accent hover:underline px-0 h-auto',
      },
      size: {
        sm: 'h-6 px-2 text-xs',
        md: 'h-7 px-2.5 text-[12.5px]',
        lg: 'h-9 px-4 text-sm',
        xl: 'h-11 px-5 text-[14px] rounded-lg [&_svg]:size-4',
        icon: 'size-7',
        'icon-sm': 'size-6',
      },
    },
    defaultVariants: { variant: 'default', size: 'md' },
  },
);

export type ButtonProps = React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean; loading?: boolean };

export function Button({ className, variant, size, asChild, loading, children, disabled, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} {...props}>
      {/* Slot takes exactly one child. */}
      {asChild ? (
        children
      ) : (
        <>
          {loading ? <Loader2 className="animate-spin" /> : null}
          {children}
        </>
      )}
    </Comp>
  );
}
