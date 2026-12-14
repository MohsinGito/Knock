// Runs a device action from any view (map inspector, list card): confirms what needs confirming,
// opens the right setup screen, and reports the result.
import type { DeviceView } from '@shared/types';
import { useState } from 'react';
import { toast } from 'sonner';
import { confirm } from '@/components/ui/confirm';
import { knock, openDialog } from '@/lib/knock';
import type { ActionId } from '@/lib/plan';
import { errorText } from '@/lib/utils';

export function useDeviceActions(d: DeviceView) {
  const [pending, setPending] = useState<ActionId | 'remove' | null>(null);

  const run = async (name: ActionId | 'remove', fn: () => Promise<unknown>, success?: string) => {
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

  const act = async (id: ActionId) => {
    switch (id) {
      case 'connect':
        return run('connect', () => knock.connect(d.id));
      case 'wake':
        return run('wake', () => knock.wake(d.id), `Wake signal sent to ${d.name}`);
      case 'disconnect':
        return run('disconnect', () => knock.disconnect(d.id));
      case 'restart':
      case 'shutdown': {
        const word = id === 'shutdown' ? 'Shut down' : 'Restart';
        const body = id === 'shutdown' ? 'Anything unsaved on it will be lost.' : 'It will be back in a minute or two.';
        if (await confirm({ title: `${word} ${d.name}?`, body, ok: word, danger: id === 'shutdown' })) return run(id, () => knock.power(d.id, id));
        return;
      }
      case 'setup-address':
        return openDialog({ kind: 'edit', id: d.id, tab: 'general' });
      case 'setup-rdp':
        return openDialog({ kind: 'edit', id: d.id, tab: 'rdp' });
      case 'setup-power':
        return openDialog({ kind: 'edit', id: d.id, tab: 'power' });
      case 'setup-freerdp':
      case 'setup-sshkey':
        return openDialog({ kind: 'settings' });
    }
  };

  const remove = async () => {
    if (await confirm({ title: `Remove ${d.name}?`, body: 'Its saved password and settings are deleted from this computer.', ok: 'Remove', danger: true }))
      void run('remove', () => knock.removeDevice(d.id), `Removed ${d.name}`);
  };

  const copy = (text: string, what: string) => void knock.copy(text).then(() => toast.success(`${what} copied`));

  return { pending, act, remove, copy };
}
