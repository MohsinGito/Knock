// Dropping files from Finder or Explorer onto a computer opens the send dialog for it.
import type { DeviceView } from '@shared/types';
import { Upload } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';
import { knock, openSend } from '@/lib/knock';
import { cn } from '@/lib/utils';

const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');

/** Drop handlers for an element that stands for `device`, and whether files are over it. */
export function useFileDrop(device: DeviceView | undefined, onDrop?: (paths: string[]) => void) {
  const [over, setOver] = useState(false);
  // dragenter/dragleave fire for every child, so count them.
  const depth = useRef(0);
  const props = device
    ? {
        onDragEnter: (e: DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          depth.current++;
          setOver(true);
        },
        onDragOver: (e: DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        },
        onDragLeave: (e: DragEvent) => {
          if (!hasFiles(e)) return;
          depth.current = Math.max(0, depth.current - 1);
          if (!depth.current) setOver(false);
        },
        onDrop: (e: DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          e.stopPropagation();
          depth.current = 0;
          setOver(false);
          const paths = [...e.dataTransfer.files].map((f) => knock.pathForFile(f)).filter(Boolean);
          if (!paths.length) return;
          if (onDrop) onDrop(paths);
          else openSend(device.id, paths);
        },
      }
    : {};
  return { over, props };
}

/** The "Send to …" veil shown over an element while files hover it (just the icon when `compact`). Its parent must be `relative`. */
export function DropVeil({ show, name, compact }: { show: boolean; name: string; compact?: boolean }) {
  if (!show) return null;
  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[inherit] border-2 border-dashed border-brand-b bg-[#0d1a22]/85 text-brand-b',
        !compact && 'text-[13px]',
      )}
    >
      {compact ? (
        <Upload className="size-4" />
      ) : (
        <span className="flex items-center gap-1.5 px-2 text-center font-semibold">
          <Upload className="size-4" />
          Send to {name}
        </span>
      )}
    </div>
  );
}
