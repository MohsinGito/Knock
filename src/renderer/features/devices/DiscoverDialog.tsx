import type { Discovered } from '@shared/types';
import { Plus, Radar, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, Spinner } from '@/components/ui/misc';
import { closeDialog, knock, openDialog, useKnock } from '@/lib/knock';
import { errorText } from '@/lib/utils';

export function DiscoverDialog() {
  const open = useKnock((s) => s.dialog?.kind === 'discover');
  const [found, setFound] = useState<Discovered[] | null>(null);
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);

  const scan = async () => {
    setScanning(true);
    setError('');
    try {
      setFound(await knock.discover());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setScanning(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: scan each time the dialog opens
  useEffect(() => {
    if (open) void scan();
    else setFound(null);
  }, [open]);

  const add = (d: Discovered) => openDialog({ kind: 'add' }, { name: d.hostname?.split('.')[0] ?? '', mac: d.mac, host: d.ip });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeDialog()}>
      {open ? (
        <DialogContent
          title="Find devices"
          description="Computers that answered on your network. A computer that's asleep won't show up: add it while it's on."
          wide
        >
          <DialogBody className="min-h-[280px] px-0 pb-0">
            {scanning && !found ? (
              <div className="flex flex-col items-center justify-center gap-3 py-16 text-muted">
                <Spinner className="size-6" />
                Looking around your network…
              </div>
            ) : error ? (
              <EmptyState icon={Radar} title="The scan didn't finish">
                {error}
              </EmptyState>
            ) : found && !found.length ? (
              <EmptyState icon={Radar} title="Nothing answered">
                Make sure this computer is on the same network as the others.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {found?.map((d) => (
                  <li key={d.ip} className="flex items-center gap-3 px-5 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px]">{d.hostname ?? <span className="text-muted">Unnamed device</span>}</div>
                      <div className="selectable font-mono text-[11.5px] text-faint">
                        {d.ip} · {d.mac || 'MAC unknown'}
                      </div>
                    </div>
                    <div className="flex gap-1">
                      {d.rdp ? <Badge tone="accent">RDP</Badge> : null}
                      {d.ssh ? <Badge tone="violet">SSH</Badge> : null}
                      {d.smb ? <Badge>Files</Badge> : null}
                    </div>
                    {d.known ? (
                      <Badge tone="ok">added</Badge>
                    ) : (
                      <Button size="sm" onClick={() => add(d)}>
                        <Plus />
                        Add
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </DialogBody>
          <DialogFooter>
            <span className="flex-1 text-[11.5px] text-faint">{found ? `${found.length} found` : ''}</span>
            <Button variant="ghost" onClick={scan} loading={scanning}>
              {scanning ? null : <RefreshCw />}
              Scan again
            </Button>
            <Button onClick={closeDialog}>Done</Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
