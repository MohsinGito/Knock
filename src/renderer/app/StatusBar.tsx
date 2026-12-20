import { onTailnet } from '@shared/net';
import type { Environment } from '@shared/types';
import { AlertTriangle, CircleCheck, KeyRound, Loader2, Monitor, Network } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { TransfersButton } from '@/features/transfer/Transfers';
import { knock, openDialog, useKnock } from '@/lib/knock';
import { errorText } from '@/lib/utils';

/** Facts about this computer (FreeRDP, SSH key, version). Re-read whenever `key` changes. */
export function useEnvironment(key?: unknown) {
  const [env, setEnv] = useState<Environment | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the trigger to re-read
  useEffect(() => {
    void knock.environment().then(setEnv);
  }, [key]);
  return [env, setEnv] as const;
}

export function StatusBar() {
  const devices = useKnock((s) => s.devices);
  const states = useKnock((s) => s.states);
  const dialog = useKnock((s) => s.dialog);
  const [env] = useEnvironment(dialog);
  const online = devices.filter((d) => states[d.id]?.presence === 'online').length;
  const needsSsh = devices.some((d) => d.sshUser) && env && !env.sshKey.exists;
  const item = 'flex items-center gap-1.5 px-2 h-full';
  const button = `${item} hover:bg-surface-2 hover:text-fg`;
  return (
    <footer className="flex h-7 shrink-0 items-center border-t border-line bg-bg-2 px-1 text-[11.5px] text-muted">
      <span className={item}>
        <Monitor className="size-3" />
        {devices.length ? `${online} of ${devices.length} online` : 'No devices'}
      </span>
      <div className="flex-1" />
      <TransfersButton className={item} />
      <TailscaleStatus item={item} button={button} />
      {env && !env.freerdp && env.platform !== 'win32' ? (
        <button type="button" className={`${button} text-warn`} onClick={() => openDialog({ kind: 'settings' })}>
          <AlertTriangle className="size-3" />
          FreeRDP not found
        </button>
      ) : env ? (
        <span className={item}>
          <CircleCheck className="size-3 text-ok" />
          Remote desktop ready
        </span>
      ) : null}
      {needsSsh ? (
        <button type="button" className={`${button} text-warn`} onClick={() => openDialog({ kind: 'settings' })}>
          <KeyRound className="size-3" />
          No SSH key
        </button>
      ) : null}
      {env ? <span className={`${item} text-faint`}>v{env.version}</span> : null}
    </footer>
  );
}

/**
 * Tailscale on this computer: shown once it's installed, or when a device's address is a Tailscale one. When it's off,
 * clicking turns it on.
 */
function TailscaleStatus({ item, button }: { item: string; button: string }) {
  const ts = useKnock((s) => s.tailscale);
  const devices = useKnock((s) => s.devices);
  const [starting, setStarting] = useState(false);
  const needed = devices.some((d) => onTailnet(d.host, ts.peers));
  if (!ts.installed) {
    if (!needed) return null;
    return (
      <button
        type="button"
        className={`${button} text-warn`}
        title="A device's address is a Tailscale one. Install Tailscale on this computer to reach it."
        onClick={() => void knock.openExternal('https://tailscale.com/download')}
      >
        <Network className="size-3" />
        Tailscale not installed
      </button>
    );
  }
  if (ts.running) {
    const peers = ts.peers.filter((p) => p.online).length;
    return (
      <span className={item} title={ts.self?.ip ? `This computer is ${ts.self.ip} on Tailscale` : undefined}>
        <Network className="size-3 text-ok" />
        Tailscale on{ts.peers.length ? ` · ${peers} of ${ts.peers.length} online` : ''}
      </span>
    );
  }
  const signIn = ts.backend === 'NeedsLogin' || ts.backend === 'NeedsMachineAuth';
  const start = async () => {
    setStarting(true);
    try {
      await knock.startTailscale();
      toast.success('Tailscale is on');
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setStarting(false);
    }
  };
  return (
    <button
      type="button"
      disabled={starting}
      className={`${button} ${needed ? 'text-warn' : ''}`}
      title={signIn ? 'Tailscale needs you to sign in' : 'Click to turn Tailscale on'}
      onClick={() => void start()}
    >
      {starting ? <Loader2 className="size-3 animate-spin" /> : <Network className="size-3" />}
      {starting ? 'Starting Tailscale…' : signIn ? 'Tailscale: sign in' : 'Tailscale off'}
    </button>
  );
}
