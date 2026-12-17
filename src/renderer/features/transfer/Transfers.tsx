// What's being sent: a button in the status bar with overall progress, and the panel it opens above it.
import { bytes, count } from '@shared/format';
import type { Transfer } from '@shared/types';
import { ArrowUpFromLine, CircleAlert, CircleCheck, Pause, Play, RotateCcw, X } from 'lucide-react';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/misc';
import { isActive, knock, showTransfers, useKnock } from '@/lib/knock';
import { duration } from '@/lib/plan';
import { cn, errorText } from '@/lib/utils';

const run = (fn: () => Promise<unknown>) => void fn().catch((e) => toast.error(errorText(e)));
const pct = (t: Pick<Transfer, 'bytes' | 'bytesDone'>) => (t.bytes ? Math.min(100, Math.floor((t.bytesDone / t.bytes) * 100)) : 0);

/** The status bar's button: overall progress while sending, otherwise how many finished. */
export function TransfersButton({ className }: { className: string }) {
  const transfers = useKnock((s) => s.transfers);
  const open = useKnock((s) => s.transfersOpen);
  if (!transfers.length) return null;
  const active = transfers.filter(isActive);
  const failed = transfers.some((t) => t.status === 'failed');
  const total = active.reduce((n, t) => ({ bytes: n.bytes + t.bytes, bytesDone: n.bytesDone + t.bytesDone }), { bytes: 0, bytesDone: 0 });
  const speed = active.reduce((n, t) => n + t.speed, 0);
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => showTransfers(!open)}
      className={cn(className, 'hover:bg-surface-2 hover:text-fg', open && 'bg-surface-2 text-fg', failed && !active.length && 'text-bad')}
    >
      {active.length ? (
        <>
          <ArrowUpFromLine className="size-3 text-brand-b" />
          <span className="tabular-nums">
            Sending {pct(total)}%{speed ? ` · ${bytes(speed)}/s` : ''}
          </span>
          <span className="h-1 w-14 overflow-hidden rounded-full bg-surface-3" aria-hidden>
            <span className="block h-full rounded-full bg-brand-b transition-[width]" style={{ width: `${pct(total)}%` }} />
          </span>
        </>
      ) : (
        <>
          {failed ? <CircleAlert className="size-3" /> : <CircleCheck className="size-3 text-ok" />}
          {count(transfers.length, 'transfer')}
        </>
      )}
    </button>
  );
}

/** The panel above the status bar, listing every transfer this session. */
export function TransfersPanel() {
  const open = useKnock((s) => s.transfersOpen);
  const transfers = useKnock((s) => s.transfers);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && showTransfers(false);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);

  if (!open || !transfers.length) return null;
  const finished = transfers.some((t) => !isActive(t) && t.status !== 'paused');
  return (
    <div
      role="region"
      aria-label="Transfers"
      className="animate-in fixed right-2 bottom-9 z-40 flex max-h-[60vh] w-[400px] flex-col rounded-lg border border-line-2 bg-surface shadow-2xl shadow-black/50"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-line pr-1.5 pl-3.5">
        <h2 className="text-[13px] font-semibold">Transfers</h2>
        <div className="flex-1" />
        {finished ? (
          <Button size="sm" variant="ghost" onClick={() => run(() => knock.clearTransfers())}>
            Clear finished
          </Button>
        ) : null}
        <Button size="icon-sm" variant="ghost" aria-label="Close transfers" onClick={() => showTransfers(false)}>
          <X />
        </Button>
      </header>
      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
        {[...transfers].reverse().map((t) => (
          <TransferRow key={t.id} t={t} />
        ))}
      </ul>
    </div>
  );
}

function line(t: Transfer): string {
  switch (t.status) {
    case 'queued':
      return 'Waiting for the transfer before it';
    case 'comparing':
      if (!t.files) return 'Connecting…';
      if (t.folders > 1 && t.target) return `Checking what's already there · ${t.checked.toLocaleString('en-US')} of ${count(t.folders, 'folder')}`;
      return `Checking what's already there · ${count(t.files, 'file')}`;
    case 'sending': {
      const left = t.speed > 0 ? ` · ${duration(((t.bytes - t.bytesDone) / t.speed) * 1000)} left` : '';
      return `${bytes(t.bytesDone)} of ${bytes(t.bytes)}${t.speed ? ` · ${bytes(t.speed)}/s` : ''}${left}`;
    }
    case 'paused':
      return `Paused at ${pct(t)}% · ${bytes(t.bytesDone)} of ${bytes(t.bytes)}`;
    case 'done': {
      const sent = t.filesDone - t.skipped;
      const took = t.endedAt ? ` · ${duration(t.endedAt - t.createdAt)}` : '';
      if (!sent) return `Already there, nothing to send${took}`;
      return `${count(sent, 'file')} sent${t.skipped ? `, ${t.skipped.toLocaleString('en-US')} already there` : ''} · ${bytes(t.bytes)}${took}`;
    }
    case 'canceled':
      return 'Canceled';
    case 'failed':
      return t.error ?? 'Failed';
  }
}

function TransferRow({ t }: { t: Transfer }) {
  const active = isActive(t);
  const p = pct(t);
  const tone = t.status === 'failed' ? 'bad' : t.status === 'done' ? 'ok' : t.status === 'paused' || t.status === 'canceled' ? 'muted' : 'brand';
  const where = t.target ?? t.dest;
  return (
    <li className="flex flex-col gap-1.5 px-3.5 py-2.5">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-medium" title={t.label}>
            {t.label}
          </span>
          <span className="selectable block truncate font-mono text-[10.5px] text-faint" title={`${t.deviceName}:${where}`}>
            to {t.deviceName} · {where}
          </span>
        </span>
        <div className="flex shrink-0 items-center">
          {t.status === 'sending' || t.status === 'comparing' || t.status === 'queued' ? (
            <Tooltip content="Pause">
              <Button size="icon-sm" variant="ghost" aria-label={`Pause ${t.label}`} onClick={() => run(() => knock.pauseTransfer(t.id))}>
                <Pause />
              </Button>
            </Tooltip>
          ) : t.status === 'paused' ? (
            <Tooltip content="Resume">
              <Button size="icon-sm" variant="ghost" aria-label={`Resume ${t.label}`} onClick={() => run(() => knock.resumeTransfer(t.id))}>
                <Play />
              </Button>
            </Tooltip>
          ) : t.status === 'failed' || t.status === 'canceled' ? (
            <Tooltip content="Try again: picks up where it stopped">
              <Button size="icon-sm" variant="ghost" aria-label={`Try ${t.label} again`} onClick={() => run(() => knock.resumeTransfer(t.id))}>
                <RotateCcw />
              </Button>
            </Tooltip>
          ) : null}
          {active || t.status === 'paused' ? (
            <Tooltip content="Cancel">
              <Button
                size="icon-sm"
                variant="ghost"
                className="hover:text-bad"
                aria-label={`Cancel ${t.label}`}
                onClick={() => run(() => knock.cancelTransfer(t.id))}
              >
                <X />
              </Button>
            </Tooltip>
          ) : null}
        </div>
      </div>
      {t.status !== 'done' && t.status !== 'failed' && t.status !== 'canceled' ? (
        <div
          className="h-1 overflow-hidden rounded-full bg-surface-3"
          role="progressbar"
          aria-valuenow={p}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${t.label} progress`}
        >
          <div
            className={cn(
              'h-full rounded-full transition-[width]',
              tone === 'brand' ? 'bg-brand-b' : 'bg-faint',
              t.status === 'comparing' && !t.bytesDone && !t.checked && 'w-1/3 animate-pulse',
            )}
            style={
              t.status === 'comparing' && !t.bytesDone
                ? t.checked
                  ? { width: `${Math.floor((t.checked / Math.max(1, t.folders)) * 100)}%` }
                  : undefined
                : { width: `${p}%` }
            }
          />
        </div>
      ) : null}
      <div className={cn('flex items-center gap-1.5 text-[11.5px] tabular-nums', tone === 'bad' ? 'text-bad' : 'text-muted')}>
        {t.status === 'done' ? <CircleCheck className="size-3 shrink-0 text-ok" /> : null}
        {t.status === 'failed' ? <CircleAlert className="size-3 shrink-0" /> : null}
        <span className={cn(t.status === 'failed' ? 'selectable' : 'truncate')}>{line(t)}</span>
        {t.status === 'sending' && t.files > 1 ? (
          <span className="ml-auto shrink-0 text-faint">
            {t.filesDone.toLocaleString('en-US')}/{t.files.toLocaleString('en-US')}
          </span>
        ) : null}
      </div>
    </li>
  );
}

/** A device's transfer in progress, in one line under its status (nothing when there's none). */
export function DeviceTransfer({ id, className }: { id: string; className?: string }) {
  const t = useKnock((s) => s.transfers.filter((t) => t.deviceId === id && isActive(t)).at(-1));
  if (!t) return null;
  const p = pct(t);
  return (
    <button
      type="button"
      onClick={() => showTransfers(true)}
      className={cn('flex w-full min-w-0 items-center gap-2 text-left text-[11.5px] text-brand-b hover:text-fg', className)}
    >
      <ArrowUpFromLine className="size-3 shrink-0" />
      <span className="truncate tabular-nums">
        {t.status === 'sending'
          ? `Receiving ${t.label} · ${p}%${t.speed ? ` · ${bytes(t.speed)}/s` : ''}`
          : t.status === 'queued'
            ? `${t.label} is waiting`
            : `Getting ready to receive ${t.label}…`}
      </span>
      <span className="ml-auto h-1 w-16 shrink-0 overflow-hidden rounded-full bg-surface-3" aria-hidden>
        <span className="block h-full rounded-full bg-brand-b transition-[width]" style={{ width: `${p}%` }} />
      </span>
    </button>
  );
}
