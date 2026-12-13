import type { DeviceView } from '@shared/types';
import { Copy, MonitorPlay, MoreHorizontal, Pencil, Power, RotateCcw, Trash2, Unplug, Zap } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Tooltip } from '@/components/ui/misc';
import { knock, lookOf, openDialog, useKnock } from '@/lib/knock';
import { ago, cn, errorText } from '@/lib/utils';

export function DeviceCard({ device: d }: { device: DeviceView }) {
  const state = useKnock((s) => s.states[d.id]);
  const look = lookOf(d, state);
  const [pending, setPending] = useState<string | null>(null);
  const busy = look.key === 'busy';
  const online = state?.presence === 'online';
  const canConnect = !!(d.host && d.rdpUser && d.hasRdpPassword);

  const run = async (name: string, fn: () => Promise<unknown>, success?: string) => {
    setPending(name);
    try {
      await fn();
      if (success) toast.success(success);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setPending(null);
    }
  };

  const connect = () => {
    if (!canConnect) {
      toast.info(d.host ? 'Add the remote desktop username and password first.' : 'Add the device address first.');
      return openDialog({ kind: 'edit', id: d.id, tab: d.host ? 'rdp' : 'general' });
    }
    void run('connect', () => knock.connect(d.id));
  };

  const powerAction = async (action: 'shutdown' | 'restart') => {
    if (!d.sshUser) {
      toast.info('Set up shutdown and restart first.');
      return openDialog({ kind: 'edit', id: d.id, tab: 'power' });
    }
    const word = action === 'shutdown' ? 'Shut down' : 'Restart';
    const body = action === 'shutdown' ? 'Anything unsaved on it will be lost.' : 'It will be back in a minute or two.';
    if (await confirm({ title: `${word} ${d.name}?`, body, ok: word, danger: action === 'shutdown' })) void run(action, () => knock.power(d.id, action));
  };

  const remove = async () => {
    if (await confirm({ title: `Remove ${d.name}?`, body: 'Its saved password and settings are deleted from this computer.', ok: 'Remove', danger: true }))
      void run('remove', () => knock.removeDevice(d.id), `Removed ${d.name}`);
  };

  const copy = (text: string, what: string) => void knock.copy(text).then(() => toast.success(`${what} copied`));

  return (
    <article
      className={cn('flex items-center gap-4 rounded-lg border border-line bg-surface px-4 py-3.5 transition-colors', online && 'glow-online border-line-2')}
    >
      <span className={`dot dot-${look.key}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h2 className="truncate text-[15px] font-semibold">{d.name}</h2>
          {online && state?.rdp ? <Badge tone="accent">RDP</Badge> : null}
          {online && state?.ssh ? <Badge tone="violet">SSH</Badge> : null}
        </div>
        <div className="selectable truncate font-mono text-[11.5px] text-faint">
          {d.host || 'no address'} · {d.mac}
        </div>
        <div
          className={cn(
            'mt-0.5 truncate text-[12.5px]',
            look.key === 'online' && 'text-ok',
            look.key === 'busy' && 'text-warn',
            look.key === 'error' && 'text-bad',
            (look.key === 'offline' || look.key === 'unknown') && 'text-muted',
          )}
        >
          {look.label}
          <span className="text-faint"> · last woken {ago(d.lastWake)}</span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {busy ? null : online ? (
          <>
            <Tooltip content="Restart">
              <Button variant="ghost" size="icon" loading={pending === 'restart'} onClick={() => powerAction('restart')} aria-label="Restart">
                {pending === 'restart' ? null : <RotateCcw />}
              </Button>
            </Tooltip>
            <Tooltip content="Shut down">
              <Button
                variant="ghost"
                size="icon"
                className="hover:text-bad"
                loading={pending === 'shutdown'}
                onClick={() => powerAction('shutdown')}
                aria-label="Shut down"
              >
                {pending === 'shutdown' ? null : <Power />}
              </Button>
            </Tooltip>
          </>
        ) : (
          <Button loading={pending === 'wake'} onClick={() => run('wake', () => knock.wake(d.id), `Wake packet sent to ${d.name}`)}>
            {pending === 'wake' ? null : <Zap />}
            Wake
          </Button>
        )}
        {state?.session ? (
          <Tooltip content="Close the remote desktop window">
            <Button className="min-w-[116px]" loading={pending === 'disconnect'} onClick={() => run('disconnect', () => knock.disconnect(d.id))}>
              {pending === 'disconnect' ? null : <Unplug />}
              Disconnect
            </Button>
          </Tooltip>
        ) : (
          <Tooltip content={canConnect ? 'Wake if needed, then open remote desktop' : 'Set up remote desktop first'}>
            <Button variant="primary" className="min-w-[116px]" loading={busy || pending === 'connect'} onClick={connect}>
              {busy || pending === 'connect' ? null : <MonitorPlay />}
              {busy ? 'Working…' : 'Connect'}
            </Button>
          </Tooltip>
        )}
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`More for ${d.name}`}>
              <MoreHorizontal />
            </Button>
          </MenuTrigger>
          <MenuContent align="end">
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
