import type { Environment } from '@shared/types';
import { AlertTriangle, CircleCheck, KeyRound, Monitor } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TransfersButton } from '@/features/transfer/Transfers';
import { knock, openDialog, useKnock } from '@/lib/knock';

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
