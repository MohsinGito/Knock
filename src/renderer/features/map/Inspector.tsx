// The panel beside the map: everything about the selected computer, with the buttons that make sense
// for it right now (Wake & connect when it's asleep, Connect when it's awake, Disconnect when a session
// is open) and a checklist of what it's set up for.
import type { DeviceView, Discovered } from '@shared/types';
import {
  CircleCheck,
  CircleDashed,
  Copy,
  MonitorPlay,
  MoreHorizontal,
  Pencil,
  Power,
  Radar,
  RotateCcw,
  Save,
  Trash2,
  Unplug,
  Upload,
  Wrench,
  Zap,
} from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Switch } from '@/components/ui/misc';
import { useDeviceActions } from '@/features/devices/actions';
import { DropVeil, useFileDrop } from '@/features/transfer/drop';
import { DeviceTransfer } from '@/features/transfer/Transfers';
import { knock, openDialog, openSend, useKnock } from '@/lib/knock';
import { type Action, type ActionId, duration, planFor, type Tone } from '@/lib/plan';
import { useNow } from '@/lib/useNow';
import { ago, cn, errorText } from '@/lib/utils';
import { draftFrom, foundKey, KindIcon, useFound } from './HouseMap';

const ICON: Record<ActionId, ComponentType<{ className?: string }>> = {
  connect: MonitorPlay,
  wake: Zap,
  disconnect: Unplug,
  restart: RotateCcw,
  shutdown: Power,
  'setup-address': Wrench,
  'setup-rdp': Wrench,
  'setup-power': Wrench,
  'setup-freerdp': Wrench,
  'setup-sshkey': Wrench,
};

const DOT: Record<Tone, string> = {
  online: 'dot-online',
  connected: 'dot-online',
  busy: 'dot-busy',
  error: 'dot-error',
  offline: '',
  unknown: 'dot-unknown',
};

export function Inspector() {
  const selected = useKnock((s) => s.selected);
  const device = useKnock((s) => s.devices.find((d) => d.id === selected));
  const { computers } = useFound();
  const found = computers.find((f) => foundKey(f) === selected);
  const drop = useFileDrop(device);
  return (
    <aside {...drop.props} aria-label="Selected computer" className="relative flex w-[320px] shrink-0 flex-col overflow-y-auto border-l border-line bg-bg-2">
      {device ? <DropVeil show={drop.over} name={device.name} /> : null}
      {device ? (
        <DeviceInspector key={device.id} d={device} />
      ) : found ? (
        <FoundInspector f={found} />
      ) : (
        <p className="m-auto max-w-[220px] text-center text-[12.5px] text-muted">Select a computer on the map to see what you can do with it.</p>
      )}
    </aside>
  );
}

function Header({ name, sub, children }: { name: string; sub: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-line-2 bg-surface text-muted">
        <KindIcon name={name} className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[17px] font-bold tracking-tight">{name}</h2>
        <div className="selectable truncate font-mono text-[11.5px] text-faint">{sub}</div>
        {children}
      </div>
    </div>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">{children}</h3>;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 border-b border-line/70 text-[12.5px] last:border-b-0">
      <span className="text-muted">{label}</span>
      <span className="min-w-0 truncate text-right">{children}</span>
    </div>
  );
}

function DeviceInspector({ d }: { d: DeviceView }) {
  const state = useKnock((s) => s.states[d.id]);
  const env = useKnock((s) => s.env);
  const now = useNow();
  const local = env ? { remoteDesktop: env.platform === 'win32' || !!env.freerdp, sshKey: env.sshKey.exists } : null;
  const plan = planFor(d, state, local, now);
  const { pending, act, remove, copy } = useDeviceActions(d);
  const online = state?.presence === 'online';

  const button = (a: Action, variant: 'hero' | 'default', size: 'xl' | 'lg') => {
    const Icon = ICON[a.id];
    return (
      <Button
        key={a.id}
        variant={variant}
        size={size}
        className={cn('w-full', a.danger && 'text-bad hover:text-bad')}
        loading={pending === a.id}
        onClick={() => void act(a.id)}
      >
        {pending === a.id ? null : <Icon />}
        {a.label}
      </Button>
    );
  };

  const setFullscreen = (fullscreen: boolean) => knock.updateDevice(d.id, { fullscreen }).catch((e) => toast.error(errorText(e)));

  return (
    <div className="flex flex-1 flex-col gap-4 p-5">
      <Header name={d.name} sub={`${d.host || 'no address'} · ${d.mac.toUpperCase()}`}>
        <span className="mt-2 inline-flex max-w-full items-center gap-2 rounded-full bg-surface-2 px-2.5 py-1 text-[11.5px] font-medium">
          <span className={cn('dot !size-2', DOT[plan.tone])} aria-hidden />
          <span className="truncate">{plan.status}</span>
        </span>
      </Header>

      {plan.error ? <p className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-[12px] text-bad">{plan.error}</p> : null}

      {plan.progress ? (
        <ol aria-label="Progress" className="grid gap-2" style={{ gridTemplateColumns: `repeat(${plan.progress.steps.length}, minmax(0, 1fr))` }}>
          {plan.progress.steps.map((step, i) => {
            const done = i < plan.progress!.index;
            const now = i === plan.progress!.index;
            return (
              <li key={step} className="flex flex-col gap-1.5">
                <span className={cn('h-1 rounded-full', done ? 'bg-ok/70' : now ? 'animate-pulse bg-warn' : 'bg-surface-3')} />
                <span className={cn('text-[11px]', done || now ? 'text-fg' : 'text-faint')}>{step}</span>
              </li>
            );
          })}
        </ol>
      ) : null}

      {plan.primary ? (
        <div className="flex flex-col gap-2">
          {button(plan.primary, 'hero', 'xl')}
          {plan.primary.hint ? <p className="text-center text-[11.5px] text-muted">{plan.primary.hint}</p> : null}
        </div>
      ) : null}

      {plan.secondary.length ? <div className="flex gap-2">{plan.secondary.map((a) => button(a, 'default', 'lg'))}</div> : null}

      <DeviceTransfer id={d.id} className="rounded-md bg-surface px-2.5 py-2" />

      <section>
        <Heading>Ready for</Heading>
        <ul className="flex flex-col">
          {plan.checklist.map((c) => (
            <li key={c.key} className="flex min-h-11 items-center gap-3">
              {c.ok ? (
                <CircleCheck className="size-[18px] shrink-0 text-ok" aria-label="Ready" />
              ) : (
                <CircleDashed className="size-[18px] shrink-0 text-warn" aria-label="Not set up" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-medium">{c.label}</span>
                <span className="block truncate text-[11.5px] text-muted">{c.detail}</span>
              </span>
              {c.fix ? (
                <Button size="sm" className="border-warn/40 bg-warn/10 text-warn hover:bg-warn/20" onClick={() => void act(c.fix!.id)}>
                  {c.fix.label.startsWith('Set up') ? 'Set up' : c.fix.label}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <Heading>Details</Heading>
        <Row label="Open full screen">
          <Switch checked={d.fullscreen} onCheckedChange={setFullscreen} aria-label="Open remote desktop full screen" />
        </Row>
        <Row label="Answers on">
          {online && (state?.rdp || state?.ssh) ? (
            <span className="inline-flex gap-1">
              {state?.rdp ? <Badge tone="accent">Remote desktop</Badge> : null}
              {state?.ssh ? <Badge tone="violet">SSH</Badge> : null}
            </span>
          ) : (
            <span className="text-faint">{online ? 'Nothing Knock uses' : '—'}</span>
          )}
        </Row>
        <Row label="Last woken">{ago(d.lastWake, now)}</Row>
        {d.lastBootMs ? <Row label="Took to start">{duration(d.lastBootMs)}</Row> : null}
      </section>

      <div className="mt-auto flex gap-2 pt-1">
        <Button className="flex-1" size="lg" onClick={() => openSend(d.id)}>
          <Upload />
          Send files…
        </Button>
        <Button className="flex-1" size="lg" onClick={() => openDialog({ kind: 'edit', id: d.id })}>
          <Pencil />
          Edit…
        </Button>
        <Menu>
          <MenuTrigger asChild>
            <Button size="lg" className="w-10 px-0" aria-label={`More for ${d.name}`}>
              <MoreHorizontal />
            </Button>
          </MenuTrigger>
          <MenuContent align="end">
            {d.host ? (
              <MenuItem onSelect={() => copy(d.host, 'Address')}>
                <Copy />
                Copy address
              </MenuItem>
            ) : null}
            <MenuItem onSelect={() => copy(d.mac, 'MAC address')}>
              <Copy />
              Copy MAC address
            </MenuItem>
            <MenuSeparator />
            <MenuItem className="text-bad [&_svg]:text-bad" onSelect={remove}>
              <Trash2 />
              Remove…
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
    </div>
  );
}

function FoundInspector({ f }: { f: Discovered }) {
  const name = f.hostname?.split('.')[0] ?? 'Unnamed computer';
  const services = [f.rdp && 'Remote desktop', f.ssh && 'SSH', f.smb && 'File sharing'].filter(Boolean) as string[];
  return (
    <div className="flex flex-1 flex-col gap-5 p-5">
      <Header name={name} sub={`${f.ip} · ${f.mac ? f.mac.toUpperCase() : 'MAC unknown'}`}>
        <span className="mt-2 inline-flex items-center gap-2 rounded-full bg-violet/10 px-2.5 py-1 text-[11.5px] font-medium text-violet">
          <Radar className="size-3" aria-hidden />
          Found on your network
        </span>
      </Header>
      <p className="text-[12.5px] text-muted">It isn’t saved in Knock yet. Save it to wake it, see when it’s up, and open remote desktop to it in one click.</p>
      <div className="flex flex-col gap-2">
        <Button variant="hero" size="xl" className="w-full" onClick={() => openDialog({ kind: 'add' }, draftFrom(f))}>
          <Save />
          Save to Knock
        </Button>
        <p className="text-center text-[11.5px] text-muted">
          {f.mac
            ? 'Its address and MAC are filled in for you'
            : 'Its address is filled in. To wake it, add its MAC address: on Windows, run ipconfig /all and copy “Physical Address”.'}
        </p>
      </div>
      <section>
        <Heading>Answers on</Heading>
        <div className="flex flex-wrap gap-1.5">
          {services.map((s) => (
            <Badge key={s} tone="violet">
              {s}
            </Badge>
          ))}
        </div>
        {f.hostname ? (
          <div className="mt-4">
            <Row label="Network name">
              <span className="selectable font-mono text-[11.5px]">{f.hostname}</span>
            </Row>
          </div>
        ) : null}
      </section>
    </div>
  );
}
