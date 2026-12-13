import { useEffect } from 'react';
import { Toaster } from 'sonner';
import { ConfirmHost } from '@/components/ui/confirm';
import { Spinner, TooltipProvider } from '@/components/ui/misc';
import { DeviceDialog } from '@/features/devices/DeviceDialog';
import { DeviceList } from '@/features/devices/DeviceList';
import { DiscoverDialog } from '@/features/devices/DiscoverDialog';
import { WakeMacDialog } from '@/features/devices/WakeMacDialog';
import { SettingsDialog } from '@/features/settings/SettingsDialog';
import { knock, openDialog, useKnock } from '@/lib/knock';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';

function useCommands() {
  useEffect(
    () =>
      knock.onCommand((cmd, arg) => {
        if (cmd === 'add') openDialog({ kind: 'add' });
        else if (cmd === 'edit' && arg) {
          const [id, tab] = arg.split(':');
          openDialog({ kind: 'edit', id, tab });
        } else if (cmd === 'discover') openDialog({ kind: 'discover' });
        else if (cmd === 'wake-mac') openDialog({ kind: 'wake-mac' });
        else if (cmd === 'settings') openDialog({ kind: 'settings' });
      }),
    [],
  );
}

export function App() {
  const ready = useKnock((s) => s.ready);
  useCommands();
  return (
    <TooltipProvider>
      <div className="flex h-full flex-col">
        <TitleBar />
        <main className="min-h-0 flex-1 overflow-y-auto">
          {ready ? (
            <DeviceList />
          ) : (
            <div className="grid h-full place-items-center">
              <Spinner className="size-6" />
            </div>
          )}
        </main>
        <StatusBar />
      </div>
      <DeviceDialog />
      <DiscoverDialog />
      <WakeMacDialog />
      <SettingsDialog />
      <ConfirmHost />
      <Toaster
        theme="dark"
        position="bottom-center"
        offset={{ bottom: 40 }}
        closeButton
        toastOptions={{ className: '!bg-surface !border-line-2 !text-fg !text-[12.5px]' }}
      />
    </TooltipProvider>
  );
}
