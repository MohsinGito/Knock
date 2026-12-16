import type { DeviceView } from '@shared/types';
import { Copy, MonitorPlay, MoreHorizontal, Pencil, Power, RotateCcw, Trash2, Unplug, Upload, Wrench, Zap } from 'lucide-react';
import type { ComponentType } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Spinner, Tooltip } from '@/components/ui/misc';
import { DropVeil, useFileDrop } from '@/features/transfer/drop';
import { DeviceTransfer } from '@/features/transfer/Transfers';
import { openDialog, openSend, useKnock } from '@/lib/knock';
import { type Action, type ActionId, planFor, type Tone } from '@/lib/plan';
import { useNow } from '@/lib/useNow';
import { ago, cn } from '@/lib/utils';
import { useDeviceActions } from './actions';

const ICON: Partial<Record<ActionId, ComponentType>> = {
  connect: MonitorPlay,
  wake: Zap,
  disconnect: Unplug,
  restart: RotateCcw,
  shutdown: Power,
};

const DOT: Record<Tone, string> = { online: 'online', connected: 'online', busy: 'busy', error: 'error', offline: 'offline', unknown: 'unknown' };
const TEXT: Record<Tone, string> = {
  online: 'text-ok',
  connected: 'text-brand-b',
  busy: 'text-warn',
  error: 'text-bad',
  offline: 'text-muted',
  unknown: 'text-muted',
};

export function DeviceCard({ device: d }: { device: DeviceView }) {
  const state = useKnock((s) => s.states[d.id]);
  const env = useKnock((s) => s.env);
  const now = useNow();
  const local = env ? { remoteDesktop: env.platform === 'win32' || !!env.freerdp, sshKey: env.sshKey.exists } : null;
  const plan = planFor(d, state, local, now);
  const { pending, act, remove, copy } = useDeviceActions(d);
  const online = state?.presence === 'online';
  const drop = useFileDrop(d);

  const secondary = (a: Action) => {
    const Icon = ICON[a.id] ?? Wrench;
    // Power actions are icons (with a tooltip); anything else (Wake only, Set up…) reads better as words.
    if (a.id === 'restart' || a.id === 'shutdown')
      return (
        <Tooltip key={a.id} content={a.label}>
          <Button
            variant="ghost"
            size="icon"
            className={cn(a.danger && 'hover:text-bad')}
            loading={pending === a.id}
            onClick={() => void act(a.id)}
            aria-label={a.label}
          >
            {pending === a.id ? null : <Icon />}
          </Button>
        </Tooltip>
      );
    return (
      <Button key={a.id} variant="ghost" loading={pending === a.id} onClick={() => void act(a.id)}>
        {pending === a.id ? null : <Icon />}
        {a.label}
      </Button>
    );
  };

  const PrimaryIcon = plan.primary ? (ICON[plan.primary.id] ?? Wrench) : null;

  return (
    <article
      {...drop.props}
      className={cn(
        'relative flex items-center gap-4 rounded-lg border border-line bg-surface px-4 py-3.5 transition-colors',
        online && 'glow-online border-line-2',
      )}
    >
      <DropVeil show={drop.over} name={d.name} />
      <span className={`dot dot-${DOT[plan.tone]}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h2 className="truncate text-[15px] font-semibold">{d.name}</h2>
          {online && state?.rdp ? <Badge tone="accent">RDP</Badge> : null}
          {online && state?.ssh ? <Badge tone="violet">SSH</Badge> : null}
        </div>
        <div className="selectable truncate font-mono text-[11.5px] text-faint">
          {d.host || 'no address'} · {d.mac}
        </div>
        <div className={cn('mt-0.5 truncate text-[12.5px]', TEXT[plan.tone])}>
          {plan.error ?? plan.status}
          {plan.tone === 'offline' || plan.error ? null : <span className="text-faint"> · last woken {ago(d.lastWake, now)}</span>}
        </div>
        <DeviceTransfer id={d.id} className="mt-1" />
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {plan.secondary.map(secondary)}
        {plan.primary && PrimaryIcon ? (
          <Tooltip content={plan.primary.hint}>
            <Button
              variant={plan.primary.id === 'disconnect' ? 'default' : 'primary'}
              className="min-w-[116px]"
              loading={pending === plan.primary.id}
              onClick={() => void act(plan.primary!.id)}
            >
              {pending === plan.primary.id ? null : <PrimaryIcon />}
              {plan.primary.label}
            </Button>
          </Tooltip>
        ) : (
          <Button variant="primary" className="min-w-[116px]" disabled>
            <Spinner className="size-3.5 text-white" />
            Working…
          </Button>
        )}
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`More for ${d.name}`}>
              <MoreHorizontal />
            </Button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem onSelect={() => openSend(d.id)}>
              <Upload />
              Send files…
            </MenuItem>
            <MenuSeparator />
            <MenuItem onSelect={() => openDialog({ kind: 'edit', id: d.id })}>
              <Pencil />
              Edit…
            </MenuItem>
            <MenuItem onSelect={() => openDialog({ kind: 'edit', id: d.id, tab: 'power' })}>
              <Power />
              Shutdown setup…
            </MenuItem>
            <MenuSeparator />
            <MenuItem onSelect={() => copy(d.mac, 'MAC address')}>
              <Copy />
              Copy MAC address
            </MenuItem>
            {d.host ? (
              <MenuItem onSelect={() => copy(d.host, 'Address')}>
                <Copy />
                Copy address
              </MenuItem>
            ) : null}
            <MenuSeparator />
            <MenuItem className="text-bad [&_svg]:text-bad" onSelect={remove}>
              <Trash2 />
              Remove…
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
    </article>
  );
}
