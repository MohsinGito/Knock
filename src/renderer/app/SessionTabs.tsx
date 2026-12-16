// One tab in the title bar for each open remote desktop: click it to bring that window forward, switch it between
// full screen and a window, or close it.
import type { DeviceView, RemoteSession } from '@shared/types';
import { Loader2, Maximize2, Minimize2, Monitor, X } from 'lucide-react';
import { useMemo } from 'react';
import { toast } from 'sonner';
import { Tooltip } from '@/components/ui/misc';
import { DropVeil, useFileDrop } from '@/features/transfer/drop';
import { knock, useKnock } from '@/lib/knock';
import { errorText } from '@/lib/utils';

type Open = { device: DeviceView; session: RemoteSession; busy: boolean };

const run = (fn: () => Promise<unknown>) => void fn().catch((e) => toast.error(errorText(e)));

export function SessionTabs() {
  const devices = useKnock((s) => s.devices);
  const states = useKnock((s) => s.states);
  const open = useMemo(
    () =>
      devices
        .flatMap((device): Open[] => {
          const st = states[device.id];
          return st?.session ? [{ device, session: st.session, busy: !!st.activity?.busy }] : [];
        })
        .sort((a, b) => a.session.since - b.session.since),
    [devices, states],
  );
  if (!open.length) return null;
  return (
    <div role="group" aria-label="Open remote desktops" className="flex min-w-0 items-center gap-1 overflow-x-auto pl-1">
      <span className="mx-1 h-5 w-px shrink-0 bg-line" aria-hidden />
      {open.map((o) => (
        <SessionTab key={o.device.id} {...o} />
      ))}
    </div>
  );
}

function SessionTab({ device: d, session, busy }: Open) {
  const full = session.fullscreen;
  // Drop files on the tab to send them to that computer.
  const drop = useFileDrop(d);
  return (
    <div
      {...drop.props}
      role="group"
      aria-label={d.name}
      className="relative flex h-7 max-w-[200px] shrink-0 items-center rounded-md border border-line bg-surface pr-0.5 text-[12px] hover:border-line-2"
    >
      <DropVeil show={drop.over} name={d.name} compact />
      <Tooltip content={`Show ${d.name}'s remote desktop`}>
        <button
          type="button"
          onClick={() => run(() => knock.showSession(d.id))}
          className="flex h-full min-w-0 items-center gap-1.5 pl-2 pr-1.5 font-medium text-fg"
        >
          {busy ? <Loader2 className="size-3.5 shrink-0 animate-spin text-warn" /> : <Monitor className="size-3.5 shrink-0 text-ok" />}
          <span className="truncate">{d.name}</span>
        </button>
      </Tooltip>
      <Tooltip content={full ? 'Reopen in a window' : 'Reopen full screen'}>
        <button
          type="button"
          disabled={busy}
          aria-label={full ? `Reopen ${d.name} in a window` : `Reopen ${d.name} full screen`}
          onClick={() => run(() => knock.reopenSession(d.id, !full))}
          className="grid size-6 shrink-0 place-items-center rounded text-muted hover:bg-surface-3 hover:text-fg disabled:opacity-40 [&_svg]:size-3.5"
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
      </Tooltip>
      <Tooltip content="Disconnect">
        <button
          type="button"
          aria-label={`Disconnect ${d.name}`}
          onClick={() => run(() => knock.disconnect(d.id))}
          className="grid size-6 shrink-0 place-items-center rounded text-muted hover:bg-bad/15 hover:text-bad [&_svg]:size-3.5"
        >
          <X />
        </button>
      </Tooltip>
    </div>
  );
}
