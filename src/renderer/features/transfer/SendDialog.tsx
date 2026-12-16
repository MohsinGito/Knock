// Send files and folders to a device: what's going (dropped or chosen), the folder it goes into, and Send.
import { bytes, count } from '@shared/format';
import type { DeviceView, Measure } from '@shared/types';
import { File, FilePlus2, Folder, FolderPlus, Upload, Wrench, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/misc';
import { closeDialog, isMac, knock, openDialog, showTransfers, useKnock } from '@/lib/knock';
import { cn, errorText } from '@/lib/utils';
import { DropVeil, useFileDrop } from './drop';

const PLACES = [
  { label: 'Desktop', path: '~/Desktop' },
  { label: 'Downloads', path: '~/Downloads' },
  { label: 'Home', path: '~' },
];

const nameOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

export function SendDialog() {
  const dialog = useKnock((s) => s.dialog);
  const devices = useKnock((s) => s.devices);
  const open = dialog?.kind === 'send';
  const device = open ? devices.find((d) => d.id === dialog.id) : undefined;
  return (
    <Dialog open={open && !!device} onOpenChange={(o) => !o && closeDialog()}>
      {device && dialog?.kind === 'send' ? <SendForm key={device.id} d={device} initial={dialog.paths} /> : null}
    </Dialog>
  );
}

function SendForm({ d, initial }: { d: DeviceView; initial: string[] }) {
  const state = useKnock((s) => s.states[d.id]);
  const env = useKnock((s) => s.env);
  const [paths, setPaths] = useState<string[]>(initial);
  const [dest, setDest] = useState(d.sendDir ?? '~/Desktop');
  const [measure, setMeasure] = useState<Measure | null>(null);
  const [measureError, setMeasureError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const add = (more: string[]) => setPaths((p) => [...p, ...more.filter((m) => !p.includes(m))]);
  const { over, props } = useFileDrop(d, add);

  useEffect(() => {
    setMeasure(null);
    setMeasureError(null);
    if (!paths.length) return;
    let live = true;
    knock.measure(paths).then(
      (m) => live && setMeasure(m),
      (e) => live && setMeasureError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [paths]);

  const blocker = useMemo(() => {
    if (!d.host) return { text: `${d.name} has no address yet.`, fix: () => openDialog({ kind: 'edit', id: d.id, tab: 'general' }), label: 'Add address' };
    if (!d.sshUser)
      return {
        text: 'Sending files uses SSH, set up the same way as shut down & restart (the sudo step is not needed).',
        fix: () => openDialog({ kind: 'edit', id: d.id, tab: 'power' }),
        label: 'Set up SSH',
      };
    if (env && !env.sshKey.exists)
      return { text: 'Knock has no SSH key on this computer yet.', fix: () => openDialog({ kind: 'settings' }), label: 'Create key' };
    return null;
  }, [d, env]);
  const offline = state?.presence === 'offline';

  const pick = async (folder: boolean) => {
    try {
      add(await knock.pickToSend(folder));
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      await knock.send(d.id, paths, dest);
      closeDialog();
      showTransfers(true);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSending(false);
    }
  };

  const summary = measure
    ? [count(measure.files, 'file'), measure.folders ? count(measure.folders, 'folder') : null, bytes(measure.bytes)].filter(Boolean).join(' · ')
    : null;

  return (
    <DialogContent title={`Send to ${d.name}`} description={d.host ? `Over SSH to ${d.sshUser || 'its user'}@${d.host}` : undefined}>
      <form onSubmit={submit} className="flex min-h-0 flex-col">
        <DialogBody>
          <section {...props} className="relative rounded-lg">
            <DropVeil show={over} name={d.name} />
            {paths.length ? (
              <div className="rounded-lg border border-line bg-bg-2">
                <ul className="max-h-48 overflow-y-auto p-1">
                  {paths.map((p) => (
                    <PathRow key={p} path={p} item={measure?.items.find((i) => i.path === p)} onRemove={() => setPaths((all) => all.filter((x) => x !== p))} />
                  ))}
                </ul>
                <div className="flex items-center gap-2 border-t border-line px-2.5 py-1.5 text-[11.5px] text-muted">
                  {measureError ? (
                    <span className="text-bad">{measureError}</span>
                  ) : summary ? (
                    <span>{summary}</span>
                  ) : (
                    <span className="flex items-center gap-1.5">
                      <Spinner className="size-3" /> Adding up…
                    </span>
                  )}
                  <div className="flex-1" />
                  <AddButtons onPick={pick} small />
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 rounded-lg border-2 border-dashed border-line-2 px-4 py-8 text-center">
                <Upload className="size-6 text-faint" />
                <p className="text-[12.5px] text-muted">Drop files or folders here, or choose them.</p>
                <AddButtons onPick={pick} />
              </div>
            )}
          </section>

          <Field
            label={`Into this folder on ${d.name}`}
            hint="Files already there and unchanged are skipped. If sending stops, sending again picks up where it left off."
          >
            <Input value={dest} onChange={(e) => setDest(e.target.value)} spellCheck={false} className="font-mono text-[12.5px]" />
          </Field>
          <div className="-mt-2 flex gap-1.5">
            {PLACES.map((p) => (
              <Button
                key={p.path}
                type="button"
                size="sm"
                variant={dest === p.path ? 'primary' : 'default'}
                onClick={() => setDest(p.path)}
                aria-pressed={dest === p.path}
              >
                {p.label}
              </Button>
            ))}
          </div>

          {blocker ? (
            <div className="flex items-center gap-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12px] text-warn">
              <span className="flex-1">{blocker.text}</span>
              <Button type="button" size="sm" className="border-warn/40 bg-warn/10 text-warn hover:bg-warn/20" onClick={blocker.fix}>
                <Wrench />
                {blocker.label}
              </Button>
            </div>
          ) : offline ? (
            <p className="rounded-lg border border-line-2 bg-surface-2 px-3 py-2 text-[12px] text-muted">{d.name} is offline. Wake it first, then send.</p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <div className="flex-1" />
          <Button type="button" variant="ghost" onClick={closeDialog}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={sending} disabled={!paths.length || !!blocker || offline || !!measureError || !dest.trim()}>
            {sending ? null : <Upload />}
            Send
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function AddButtons({ onPick, small }: { onPick(folder: boolean): void; small?: boolean }) {
  const size = small ? 'sm' : 'md';
  // macOS's dialog takes files and folders together; Windows and Linux ask for one kind.
  if (isMac)
    return (
      <Button type="button" size={size} onClick={() => onPick(false)}>
        <FilePlus2 />
        Choose…
      </Button>
    );
  return (
    <div className="flex gap-1.5">
      <Button type="button" size={size} onClick={() => onPick(false)}>
        <FilePlus2 />
        Files…
      </Button>
      <Button type="button" size={size} onClick={() => onPick(true)}>
        <FolderPlus />
        Folder…
      </Button>
    </div>
  );
}

function PathRow({ path, item, onRemove }: { path: string; item?: Measure['items'][number]; onRemove(): void }) {
  const name = nameOf(path);
  const Icon = item?.folder ? Folder : File;
  return (
    <li className="group flex h-7 items-center gap-2 rounded px-1.5 text-[12.5px] hover:bg-surface-2">
      <Icon className={cn('size-3.5 shrink-0', item?.folder ? 'text-brand-b' : 'text-muted')} />
      <span className="truncate font-medium">{name}</span>
      <span className="selectable min-w-0 flex-1 truncate font-mono text-[10.5px] text-faint">{path}</span>
      {item ? <span className="shrink-0 text-[11px] tabular-nums text-muted">{bytes(item.bytes)}</span> : null}
      <button
        type="button"
        aria-label={`Remove ${name}`}
        onClick={onRemove}
        className="grid size-5 shrink-0 place-items-center rounded text-faint opacity-0 hover:bg-surface-3 hover:text-fg group-hover:opacity-100 focus-visible:opacity-100"
      >
        <X className="size-3" />
      </button>
    </li>
  );
}
