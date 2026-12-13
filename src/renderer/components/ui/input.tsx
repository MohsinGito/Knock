import type * as React from 'react';
import { cn } from '@/lib/utils';

const field =
  'w-full rounded-md border border-line bg-bg-2 px-2.5 text-[13px] text-fg placeholder:text-faint outline-none transition-colors focus:border-accent disabled:opacity-50';

export const Input = ({ className, ...props }: React.ComponentProps<'input'>) => <input className={cn(field, 'h-8', className)} {...props} />;

export const Textarea = ({ className, ...props }: React.ComponentProps<'textarea'>) => (
  <textarea className={cn(field, 'py-2 min-h-16 resize-y leading-relaxed', className)} {...props} />
);

// Our own chevron instead of the browser's, which sits hard against the right edge.
const chevron = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#8d94a3" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>')}")`;

export const NativeSelect = ({ className, style, ...props }: React.ComponentProps<'select'>) => (
  <select
    className={cn(field, 'h-8 cursor-pointer appearance-none bg-[length:12px] bg-[position:right_10px_center] bg-no-repeat pr-8', className)}
    style={{ backgroundImage: chevron, ...style }}
    {...props}
  />
);

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      {label ? <span className="text-xs font-medium text-muted">{label}</span> : null}
      {children}
      {hint ? <span className="text-[11.5px] text-faint">{hint}</span> : null}
    </label>
  );
}
